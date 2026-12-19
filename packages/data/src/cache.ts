export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlSec: number): Promise<void>;
}

export class MemoryCache implements Cache {
  private items = new Map<string, { v: unknown; exp: number }>();
  constructor(private now: () => number = Date.now) {}
  async get<T>(key: string): Promise<T | undefined> {
    const it = this.items.get(key);
    if (!it) return undefined;
    if (it.exp < this.now()) { this.items.delete(key); return undefined; }
    return it.v as T;
  }
  async set(key: string, value: unknown, ttlSec: number): Promise<void> {
    if (this.items.size > 5000) this.items.clear();
    this.items.set(key, { v: value, exp: this.now() + ttlSec * 1000 });
  }
}
