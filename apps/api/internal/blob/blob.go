// Package blob membungkus penyimpanan objek S3-compatible (Garage, MinIO, AWS S3, R2).
// Browser mengunggah dan mengunduh langsung ke storage memakai presigned URL;
// API hanya menandatangani dan memeriksa objek.
package blob

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/cors"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

var ErrNotFound = errors.New("object not found")

type Config struct {
	Endpoint  string // host:port yang dipakai API, mis. garage:3900
	PublicURL string // URL yang dijangkau browser, mis. https://files.example.com
	Region    string
	Bucket    string
	AccessKey string
	SecretKey string
	UseSSL    bool
}

type Store struct {
	client *minio.Client // operasi dari API (stat, hapus, CORS)
	signer *minio.Client // hanya menandatangani URL untuk host publik; tidak pernah dipanggil ke jaringan
	bucket string
}

func New(cfg Config) (*Store, error) {
	creds := credentials.NewStaticV4(cfg.AccessKey, cfg.SecretKey, "")
	client, err := minio.New(cfg.Endpoint, &minio.Options{
		Creds: creds, Secure: cfg.UseSSL, Region: cfg.Region, BucketLookup: minio.BucketLookupPath,
	})
	if err != nil {
		return nil, fmt.Errorf("S3_ENDPOINT: %w", err)
	}
	pub, err := url.Parse(cfg.PublicURL)
	if err != nil || pub.Host == "" {
		return nil, fmt.Errorf("S3_PUBLIC_URL tidak valid: %q", cfg.PublicURL)
	}
	// Region wajib diisi agar minio-go tidak menanyakan lokasi bucket ke host publik.
	signer, err := minio.New(pub.Host, &minio.Options{
		Creds: creds, Secure: pub.Scheme == "https", Region: cfg.Region, BucketLookup: minio.BucketLookupPath,
	})
	if err != nil {
		return nil, err
	}
	return &Store{client: client, signer: signer, bucket: cfg.Bucket}, nil
}

// Init memastikan bucket ada dan mengizinkan upload langsung dari origin web.
func (s *Store) Init(ctx context.Context, webOrigin string) error {
	ok, err := s.client.BucketExists(ctx, s.bucket)
	if err != nil {
		return fmt.Errorf("cek bucket %s: %w", s.bucket, err)
	}
	if !ok {
		return fmt.Errorf("bucket %s belum dibuat", s.bucket)
	}
	err = s.client.SetBucketCors(ctx, s.bucket, cors.NewConfig([]cors.Rule{{
		AllowedOrigin: []string{webOrigin},
		AllowedMethod: []string{http.MethodPut, http.MethodGet},
		AllowedHeader: []string{"*"},
		MaxAgeSeconds: 3600,
	}}))
	// MinIO tidak mendukung CORS per bucket; CORS-nya diatur global lewat MINIO_API_CORS_ALLOW_ORIGIN
	// (bawaan: semua origin). Storage seperti itu tetap bisa dipakai.
	if code := minio.ToErrorResponse(err).Code; code == "NotImplemented" || code == "MethodNotAllowed" {
		slog.Warn("storage tidak mendukung CORS per bucket; pastikan CORS storage mengizinkan WEB_ORIGIN",
			"bucket", s.bucket, "origin", webOrigin)
		return nil
	}
	return err
}

// PresignPut menandatangani upload satu objek. Content-Type dan Content-Length ikut
// ditandatangani, jadi browser tidak bisa mengirim file lebih besar dari yang dideklarasikan.
func (s *Store) PresignPut(ctx context.Context, key, contentType string, size int64) (string, error) {
	h := http.Header{}
	h.Set("Content-Type", contentType)
	h.Set("Content-Length", strconv.FormatInt(size, 10))
	u, err := s.signer.PresignHeader(ctx, http.MethodPut, s.bucket, key, 15*time.Minute, nil, h)
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// PresignGet menandatangani unduhan. download=true memaksa browser menyimpan file, bukan menampilkannya.
func (s *Store) PresignGet(ctx context.Context, key, fileName string, download bool, ttl time.Duration) (string, error) {
	q := url.Values{}
	if download {
		// FormatMediaType memakai filename*=utf-8''… untuk nama non-ASCII (RFC 2231).
		q.Set("response-content-disposition", mime.FormatMediaType("attachment", map[string]string{"filename": fileName}))
	}
	u, err := s.signer.PresignedGetObject(ctx, s.bucket, key, ttl, q)
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// Put mengunggah objek dari API/worker (mis. hasil export XLSX).
func (s *Store) Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) error {
	_, err := s.client.PutObject(ctx, s.bucket, key, r, size, minio.PutObjectOptions{ContentType: contentType})
	return err
}

type Info struct {
	Size        int64
	ContentType string
}

func (s *Store) Stat(ctx context.Context, key string) (Info, error) {
	o, err := s.client.StatObject(ctx, s.bucket, key, minio.StatObjectOptions{})
	if err != nil {
		if minio.ToErrorResponse(err).StatusCode == http.StatusNotFound {
			return Info{}, ErrNotFound
		}
		return Info{}, err
	}
	return Info{Size: o.Size, ContentType: o.ContentType}, nil
}

// Remove menghapus objek (mis. file jawaban dari respons yang dihapus). Objek yang sudah tidak ada
// tidak dianggap error.
func (s *Store) Remove(ctx context.Context, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	ch := make(chan minio.ObjectInfo, len(keys))
	for _, k := range keys {
		ch <- minio.ObjectInfo{Key: k}
	}
	close(ch)
	var first error
	for e := range s.client.RemoveObjects(ctx, s.bucket, ch, minio.RemoveObjectsOptions{}) {
		if e.Err != nil && minio.ToErrorResponse(e.Err).StatusCode != http.StatusNotFound && first == nil {
			first = fmt.Errorf("hapus %s: %w", e.ObjectName, e.Err)
		}
	}
	return first
}

// CopyPrefix menyalin semua objek berawalan from ke awalan to (mis. aset formulir yang disalin).
// Mengembalikan jumlah objek yang disalin.
func (s *Store) CopyPrefix(ctx context.Context, from, to string) (int, error) {
	n := 0
	for o := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: from, Recursive: true}) {
		if o.Err != nil {
			return n, o.Err
		}
		dst := minio.CopyDestOptions{Bucket: s.bucket, Object: to + strings.TrimPrefix(o.Key, from)}
		if _, err := s.client.CopyObject(ctx, dst, minio.CopySrcOptions{Bucket: s.bucket, Object: o.Key}); err != nil {
			return n, fmt.Errorf("salin %s: %w", o.Key, err)
		}
		n++
	}
	return n, nil
}

// FormPrefixes adalah awalan semua objek milik satu formulir: aset editor (forms/), file jawaban
// responden (responses/), dan hasil export (exports/). Harus mengikuti key yang dibuat di
// httpapi/upload.go dan jobs/worker.go.
func FormPrefixes(formID string) []string {
	return []string{"forms/" + formID + "/", "responses/" + formID + "/", "exports/" + formID + "/"}
}

// RemoveForm menghapus semua objek milik formulir yang dihapus permanen.
func (s *Store) RemoveForm(ctx context.Context, formID string) error {
	for _, prefix := range FormPrefixes(formID) {
		ch := make(chan minio.ObjectInfo)
		var listErr error
		go func() {
			defer close(ch)
			for o := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
				if o.Err != nil {
					listErr = o.Err
					return
				}
				ch <- o
			}
		}()
		var first error
		for e := range s.client.RemoveObjects(ctx, s.bucket, ch, minio.RemoveObjectsOptions{}) {
			if e.Err != nil && first == nil {
				first = fmt.Errorf("hapus %s: %w", e.ObjectName, e.Err)
			}
		}
		if listErr != nil {
			return fmt.Errorf("daftar %s: %w", prefix, listErr)
		}
		if first != nil {
			return first
		}
	}
	return nil
}

// Walk memanggil fn untuk setiap objek berawalan prefix (mis. saat membersihkan file lama).
func (s *Store) Walk(ctx context.Context, prefix string, fn func(key string, modified time.Time) error) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel() // hentikan listing bila fn berhenti lebih awal
	for o := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if o.Err != nil {
			return o.Err
		}
		if err := fn(o.Key, o.LastModified); err != nil {
			return err
		}
	}
	return nil
}
