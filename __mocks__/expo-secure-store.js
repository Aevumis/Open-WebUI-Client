const store = new Map();
const check = (key) => {
  if (!/^[\w.-]+$/.test(key)) throw new Error(`Invalid key: ${key}`);
};
module.exports = {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(async (k) => (check(k), store.get(k) ?? null)),
  setItemAsync: jest.fn(async (k, v) => (check(k), void store.set(k, v))),
  deleteItemAsync: jest.fn(async (k) => (check(k), void store.delete(k))),
  __reset: () => store.clear(),
};
