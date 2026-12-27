// Хранилище в оперативной памяти: для предпросмотра и на случай, если постоянное хранилище недоступно.
export function createMemoryDriver() {
  const stores = new Map();
  const s = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  return {
    persistent: false,
    async get(store, key) { return s(store).get(key); },
    async put(store, key, value) { s(store).set(key, value); },
    async del(store, key) { s(store).delete(key); },
    async all(store) { return [...s(store).values()]; },
  };
}

export async function createDriver() {
  return createMemoryDriver();
}
