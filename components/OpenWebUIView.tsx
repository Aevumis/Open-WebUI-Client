import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, useColorScheme } from "react-native";
import Toast from "react-native-toast-message";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import {
  attachScript,
  composeScript,
  downloadScript,
  fileChunkScript,
  fileEndScript,
  filesEndScript,
  pageScript,
  parsePageMessage,
  requestScript,
  savedChatScript,
  setDarkScript,
  setOnlineScript,
  type PageMessage,
} from "../lib/bridge";
import { cacheApiResponse, readCachedEntry } from "../lib/cache";
import { NETWORK_TIMEOUT, SHARE_CHUNK_BYTES, SHARE_MAX_BYTES } from "../lib/constants";
import { getErrorMessage } from "../lib/error-utils";
import { sanitizeFilename } from "../lib/file-utils";
import { finishShare } from "../lib/finish-share";
import { uuid } from "../lib/ids";
import { debug as logDebug, warn as logWarn } from "../lib/log";
import { openDownload, saveCookies, saveToDownloads } from "../lib/native-storage";
import type { ServerEngine } from "../lib/server-engine";
import type { SessionRequest } from "../lib/session";
import { STORAGE_KEYS } from "../lib/storage-keys";
import { getStorageJSON, setStorageJSON } from "../lib/storage-utils";
import {
  getPendingShare,
  setPendingShare,
  usePendingShare,
  type Share,
  type SharedFile,
} from "../lib/share";
import {
  joinUrl,
  NetworkError,
  parseJSON,
  registerPageTransport,
  type ApiResponse,
} from "../lib/transport";
import { ConversationData, OutboxBody } from "../lib/types";
import { safeParseUrl } from "../lib/url-utils";

type Pending = { resolve: (r: ApiResponse) => void; reject: (e: Error) => void };

export default function OpenWebUIView({
  engine,
  online,
  chatId,
  approval,
  onApproved,
  onLoadFailed,
}: {
  engine: ServerEngine;
  online: boolean;
  /** Opens this chat instead of a new one. */
  chatId?: string;
  /** Shows the server's page to approve this app's own session. */
  approval?: SessionRequest | null;
  onApproved: (callbackUrl: string) => void;
  onLoadFailed: () => void;
}) {
  const { baseUrl, host } = engine;
  const webref = useRef<WebView>(null);
  const dark = useColorScheme() === "dark";
  const nonce = useMemo(() => uuid(), []);
  const pending = useRef(new Map<string, Pending>());
  const unregister = useRef<(() => void) | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const signingIn = useRef(true);

  // Later changes are sent to the running page, so the script itself stays the same.
  const initial = useRef({ online, dark });
  const script = useMemo(() => pageScript({ host, nonce, ...initial.current }), [host, nonce]);
  const latest = useRef({ online, dark });
  latest.current = { online, dark };

  const inject = useCallback((js: string) => webref.current?.injectJavaScript(js), []);
  useEffect(() => inject(setOnlineScript(online)), [inject, online]);
  useEffect(() => inject(setDarkScript(dark)), [inject, dark]);

  // What was shared waits until there is a signed-in page to put it in.
  const share = usePendingShare();
  const tries = useRef<{ share: Share | null; count: number }>({ share: null, count: 0 });
  useEffect(() => {
    if (share?.to?.host !== host || !signedIn) return;
    const { chatId: to } = share.to;
    if (tries.current.share !== share) tries.current = { share, count: 0 };
    // Once more after opening the right page. If that isn't where we end up, it won't open.
    if (++tries.current.count > 3) return chooseAgain();
    const url = to ? joinUrl(baseUrl, `/c/${to}`) : baseUrl;
    inject("text" in share ? composeScript(share.text, url, to) : attachScript(url, to));
  }, [share, signedIn, inject, baseUrl, host]);

  /** Requests in flight die with the page they were made from. */
  const disconnectPage = useCallback(() => {
    unregister.current?.();
    unregister.current = null;
    pending.current.forEach((p) => p.reject(new NetworkError("The page was closed")));
    pending.current.clear();
  }, []);
  useEffect(() => disconnectPage, [disconnectPage]);
  useEffect(() => {
    engine.pageLoading();
    return () => engine.pageDone();
  }, [engine]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") saveCookies().catch(() => {});
    });
    return () => sub.remove();
  }, []);

  const connectPage = useCallback(() => {
    disconnectPage();
    unregister.current = registerPageTransport(host, {
      kind: "page",
      request: (path, { method = "GET", body, timeoutMs = NETWORK_TIMEOUT } = {}) =>
        new Promise((resolve, reject) => {
          const id = uuid();
          // The page has its own timeout; this one covers a page that never answers.
          const timer = setTimeout(
            () => settle.reject(new NetworkError("Timed out")),
            timeoutMs + 2000
          );
          const done = () => {
            clearTimeout(timer);
            pending.current.delete(id);
          };
          const settle: Pending = {
            resolve: (r) => (done(), resolve(r)),
            reject: (e) => (done(), reject(e)),
          };
          pending.current.set(id, settle);
          inject(requestScript(id, path, method, body, timeoutMs));
        }),
    });
    engine.pageReady();
  }, [disconnectPage, engine, host, inject]);

  const handle = useCallback(
    async (msg: PageMessage) => {
      switch (msg.type) {
        case "installed":
          signingIn.current = false;
          setSignedIn(false);
          inject(setOnlineScript(latest.current.online) + setDarkScript(latest.current.dark));
          break;
        case "ready":
          setSignedIn(true);
          saveCookies().catch(() => {});
          connectPage();
          break;
        case "signedOut":
          setSignedIn(false);
          disconnectPage();
          await engine.pageSignedOut();
          break;
        case "userSignedOut":
          await engine.userSignedOut();
          break;
        case "log":
          logDebug("webview", msg.event, msg.detail);
          break;
        case "apiResponse": {
          const request = pending.current.get(msg.id);
          if (msg.status === 0) request?.reject(new NetworkError(msg.body));
          else request?.resolve({ status: msg.status, json: parseJSON(msg.body) });
          break;
        }
        case "authToken":
          await engine.tokenCaptured(msg.token);
          break;
        case "queueMessage":
          try {
            await engine.queueMessage(msg.chatId, msg.body as OutboxBody);
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            Toast.show({
              type: "info",
              text1: "Message queued",
              text2: "It will be sent when the server is back.",
            });
          } catch (e) {
            // The composer is already empty, so give the text back in full.
            const text = "uiText" in msg.body ? String(msg.body.uiText) : "";
            Toast.show({
              type: "error",
              text1: "Couldn’t queue your message",
              text2: text || getErrorMessage(e),
              autoHide: false,
            });
          }
          break;
        case "cannotQueue":
          Toast.show({
            type: "info",
            text1: "You’re offline",
            text2: "New chats need a connection. Messages in existing chats can be queued.",
          });
          break;
        case "composed":
          finishShare();
          break;
        case "filesWanted": {
          const wanted = getPendingShare();
          if (!wanted || !("files" in wanted)) break;
          for (const file of wanted.files) {
            for await (const chunk of readChunks(file)) {
              if (getPendingShare() !== wanted) return;
              inject(fileChunkScript(chunk));
            }
            inject(fileEndScript(file.name, file.type));
          }
          inject(filesEndScript());
          break;
        }
        case "chatMissing":
          chooseAgain();
          break;
        case "filesRefused":
          throw new Error("The page didn’t take the files");
        case "cacheResponse":
          await cacheApiResponse(host, {
            url: msg.url,
            capturedAt: Date.now(),
            data: msg.data as ConversationData,
          });
          break;
        case "externalLink":
          await WebBrowser.openBrowserAsync(msg.url);
          break;
        case "downloadBlob": {
          const name = sanitizeFilename(msg.filename);
          const saved = await saveToDownloads(name, msg.mime, msg.base64);
          if (saved) {
            Toast.show({
              type: "success",
              text1: "Saved to Downloads",
              text2: `${name}. Tap to open.`,
              onPress: () =>
                void openDownload(saved).catch(() =>
                  Toast.show({ type: "info", text1: "No app can open this file" })
                ),
            });
            break;
          }
          const uri = await downloadPath(name);
          await FileSystem.writeAsStringAsync(uri, msg.base64, {
            encoding: FileSystem.EncodingType.Base64,
          });
          await Sharing.shareAsync(uri, { mimeType: msg.mime });
          break;
        }
        case "downloadFailed":
          throw new Error(msg.detail);
        case "webVersion": {
          // After a server update, files of the old site only take up space.
          const key = STORAGE_KEYS.webVersion(host);
          if ((await getStorageJSON<string | null>(key, null)) === msg.version) break;
          webref.current?.clearCache?.(true);
          await setStorageJSON(key, msg.version);
          break;
        }
        case "savedChat": {
          const entry = await readCachedEntry(host, msg.chatId).catch(() => null);
          inject(savedChatScript(msg.id, entry?.data));
          break;
        }
      }
    },
    [connectPage, disconnectPage, engine, host, inject]
  );

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      const msg = parsePageMessage(e.nativeEvent.data, nonce);
      if (!msg) return;
      handle(msg).catch((err) => {
        logWarn("webview", `${msg.type} failed`, { error: getErrorMessage(err) });
        if (msg.type === "downloadBlob" || msg.type === "downloadFailed") {
          Toast.show({ type: "error", text1: "Couldn’t save the file" });
        }
        if (msg.type === "filesWanted" || msg.type === "filesRefused") {
          finishShare();
          Toast.show({
            type: "error",
            text1: "Couldn’t add what you shared",
            text2: err instanceof TooLargeError ? err.message : undefined,
          });
        }
      });
    },
    [handle, nonce]
  );

  return (
    <WebView
      ref={webref}
      source={{
        uri: approval?.approvalUrl ?? (chatId ? joinUrl(baseUrl, `/c/${chatId}`) : baseUrl),
      }}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      geolocationEnabled
      javaScriptEnabled
      domStorageEnabled
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      // Camera and microphone are requested by the system when the page first uses them.
      mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
      forceDarkOn={dark}
      allowsBackForwardNavigationGestures
      startInLoadingState
      // The second is a safety net for Android, where the first can run late or not at all.
      // The script installs itself only once per page.
      injectedJavaScriptBeforeContentLoaded={script}
      injectedJavaScript={script}
      onMessage={onMessage}
      onLoadStart={(e) => {
        if (!e.nativeEvent.url.includes("#")) disconnectPage();
      }}
      onShouldStartLoadWithRequest={(req) => {
        if (approval?.isCallback(req.url)) {
          onApproved(req.url);
          return false;
        }
        // Embedded content, such as a video in a chat, stays where it is.
        if (req.isTopFrame === false) return true;
        const url = safeParseUrl(req.url);
        if (!url || !/^https?:$/.test(url.protocol)) return req.url.startsWith("about:");
        if (url.host === host) {
          // Single sign-on, or a proxy in front of the server, may redirect to another site to
          // sign in. That ends when one of the server's own pages loads.
          signingIn.current = true;
          return true;
        }
        if (signingIn.current) return true;
        void WebBrowser.openBrowserAsync(req.url);
        return false;
      }}
      // iOS only; Android's download manager handles these itself. The page fetches the file,
      // because a request from here would lack its session.
      onFileDownload={({ nativeEvent: { downloadUrl } }) => {
        const name = safeParseUrl(downloadUrl)?.pathname.split("/").pop();
        inject(downloadScript(downloadUrl, name || "download"));
      }}
      onError={({ nativeEvent }) => {
        engine.pageDone();
        // Android can start loading the callback before we have answered.
        if (approval?.isCallback(nativeEvent.url)) onApproved(nativeEvent.url);
        else onLoadFailed();
      }}
      onHttpError={({ nativeEvent }) => {
        if (nativeEvent.statusCode >= 502 && safeParseUrl(nativeEvent.url)?.host === host) {
          onLoadFailed();
        }
      }}
      // A crashed page leaves a blank screen until it is reloaded.
      onContentProcessDidTerminate={() => webref.current?.reload()}
    />
  );
}

/** Asks for another chat, keeping what was shared. */
function chooseAgain() {
  const share = getPendingShare();
  if (!share?.to) return;
  setPendingShare({ ...share, to: undefined });
  Toast.show({ type: "error", text1: "Couldn’t open that chat", text2: "Choose another one." });
}

class TooLargeError extends Error {}

/** In parts, because a long video doesn't fit in memory as one piece of text. */
async function* readChunks({ uri, name }: SharedFile): AsyncGenerator<string> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) throw new Error("The shared file is gone");
  if (info.size > SHARE_MAX_BYTES) throw new TooLargeError(`${name} is larger than 100 MB.`);
  for (let position = 0; position < info.size; position += SHARE_CHUNK_BYTES) {
    yield await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
      position,
      length: SHARE_CHUNK_BYTES,
    });
  }
}

/** Files are handed straight to the share sheet, so the copy we keep can be temporary. */
async function downloadPath(name: string): Promise<string> {
  const dir = `${FileSystem.cacheDirectory}downloads/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  return dir + encodeURIComponent(name);
}
