package ratelimit

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

func exercise(t *testing.T, l Limiter) {
	ctx := context.Background()
	key := "test:" + time.Now().Format(time.RFC3339Nano)
	for i := 1; i <= 3; i++ {
		r, err := l.Allow(ctx, key, 3, 300*time.Millisecond)
		if err != nil || !r.Allowed || r.Remaining != 3-i {
			t.Fatalf("request %d: %+v err=%v", i, r, err)
		}
	}
	r, _ := l.Allow(ctx, key, 3, 300*time.Millisecond)
	if r.Allowed || r.RetryAfter <= 0 {
		t.Fatalf("request ke-4 harus ditolak dengan RetryAfter: %+v", r)
	}
	time.Sleep(350 * time.Millisecond)
	if r, _ := l.Allow(ctx, key, 3, 300*time.Millisecond); !r.Allowed {
		t.Fatal("jendela baru harus mengizinkan lagi")
	}

	// Konkuren: tepat `limit` yang lolos.
	key2 := key + ":burst"
	var wg sync.WaitGroup
	var mu sync.Mutex
	allowed := 0
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if r, _ := l.Allow(ctx, key2, 10, time.Second); r.Allowed {
				mu.Lock()
				allowed++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if allowed != 10 {
		t.Fatalf("burst: %d lolos, seharusnya 10", allowed)
	}
}

func TestMemory(t *testing.T) { exercise(t, NewMemory()) }

func TestRedis(t *testing.T) {
	url := os.Getenv("TEST_REDIS_URL")
	if url == "" {
		t.Skip("TEST_REDIS_URL tidak diset")
	}
	opt, err := redis.ParseURL(url)
	if err != nil {
		t.Fatal(err)
	}
	c := redis.NewClient(opt)
	defer c.Close()
	exercise(t, NewRedis(c))
}
