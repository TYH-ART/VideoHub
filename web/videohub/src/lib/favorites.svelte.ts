import { PersistedLocalStorage } from '@immich/ui';

const FAVORITES_STORAGE_KEY = 'videohub:favorites:v1';

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

class FavoritesStore {
  #storage = new PersistedLocalStorage<string[]>(FAVORITES_STORAGE_KEY, [], {
    valid: isStringArray,
  });

  get ids(): string[] {
    return this.#storage.current;
  }

  get idSet(): ReadonlySet<string> {
    return new Set(this.#storage.current);
  }

  get count(): number {
    return this.#storage.current.length;
  }

  has(id: string): boolean {
    return this.idSet.has(id);
  }

  toggle(id: string): boolean {
    const current = this.#storage.current;
    if (current.includes(id)) {
      this.#storage.current = current.filter((item) => item !== id);
      return false;
    }
    this.#storage.current = [...current, id];
    return true;
  }
}

export const favoritesStore = new FavoritesStore();
