// The parts of modules/storage that tests need, with the same format as on Android.
const zlib = require("zlib");

const modules = {
  AppStorage: {
    deflate: async (text) => new Uint8Array(zlib.deflateSync(text)),
    inflate: async (data) => zlib.inflateSync(data).toString(),
    contain: async (data, needle) =>
      data.map((d) => zlib.inflateSync(d).toString().toLowerCase().includes(needle)),
    deleteOldTempFiles: async () => 0,
    saveCookies: async () => {},
    saveToDownloads: async () => null,
    openDownload: async () => {},
    shareDownload: async () => {},
    notifyDownload: async () => {},
  },
};

module.exports = { requireOptionalNativeModule: (name) => modules[name] ?? null };
