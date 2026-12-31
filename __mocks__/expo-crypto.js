const { createHash, randomBytes, randomUUID } = require("node:crypto");
module.exports = {
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  CryptoEncoding: { BASE64: "base64" },
  getRandomBytes: (n) => new Uint8Array(randomBytes(n)),
  randomUUID,
  digestStringAsync: async (algorithm, data, { encoding }) =>
    createHash(algorithm).update(data).digest(encoding),
};
