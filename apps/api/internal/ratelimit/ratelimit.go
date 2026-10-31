// Package ratelimit menyediakan pembatas laju fixed-window.
// Redis dipakai di produksi agar batas berlaku untuk semua instance API;
// implementasi memori hanya untuk lokal/test (batas per proses).
package ratelimit

import (
	"context"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

type Result struct {
	Allowed    bool
	Limit      int
	Remaining  int
	RetryAfter time.Duration // sisa waktu jendela saat ini
}

type Limiter interface {
	Allow(ctx context.Context, key string, limit int, window time.Duration) (Result, error)
}

// ---------- Redis ----------

// INCR + PEXPIRE dalam satu skrip agar atomik: kunci yang baru dibuat
// selalu mendapat TTL, walau banyak request datang bersamaan.
var script = redis.NewScript(`
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {n, ttl}
`)

type Redis struct{ c redis.UniversalClient }

func NewRedis(c redis.UniversalClient) *Redis { return &Redis{c: c} }

func (r *Redis) Allow(ctx context.Context, key string, limit int, window time.Duration) (Result, error) {
	v, err := script.Run(ctx, r.c, []string{"rl:" + key}, window.Milliseconds()).Int64Slice()
	if err != nil {
		return Result{Allowed: true, Limit: limit, Remaining: limit}, err
	}
	return result(int(v[0]), limit, time.Duration(v[1])*time.Millisecond), nil
}

// ---------- Memori ----------

type entry struct {
	n     int
	reset time.Time
}

type Memory struct {
	mu sync.Mutex
	m  map[string]*entry
}

func NewMemory() *Memory {
	m := &Memory{m: map[string]*entry{}}
	go func() {
		for range time.Tick(time.Minute) {
			m.mu.Lock()
			now := time.Now()
			for k, e := range m.m {
				if now.After(e.reset) {
					delete(m.m, k)
				}
			}
			m.mu.Unlock()
		}
	}()
	return m
}

func (m *Memory) Allow(_ context.Context, key string, limit int, window time.Duration) (Result, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	e := m.m[key]
	if e == nil || now.After(e.reset) {
		e = &entry{reset: now.Add(window)}
		m.m[key] = e
	}
	e.n++
	return result(e.n, limit, e.reset.Sub(now)), nil
}

func result(n, limit int, ttl time.Duration) Result {
	return Result{Allowed: n <= limit, Limit: limit, Remaining: max(limit-n, 0), RetryAfter: ttl}
}
