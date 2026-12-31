// Minimal OpenAI-compatible model that echoes the user messages it received.
const http = require("http");

const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (req.url.endsWith("/models")) {
    res.setHeader("content-type", "application/json");
    return res.end(
      JSON.stringify({ object: "list", data: [{ id: "stub-model", object: "model" }] })
    );
  }
  const { messages = [], stream } = JSON.parse(raw || "{}");
  const text = (c) => (typeof c === "string" ? c : c.map((p) => p.text ?? "").join(""));
  const users = messages.filter((m) => m.role === "user").map((m) => text(m.content));
  const content = `seen: ${users.join(" | ")}`;
  const base = { id: "x", created: 0, model: "stub-model" };
  if (!stream) {
    res.setHeader("content-type", "application/json");
    const choices = [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }];
    return res.end(JSON.stringify({ ...base, object: "chat.completion", choices }));
  }
  res.setHeader("content-type", "text/event-stream");
  const send = (delta, finish_reason = null) =>
    res.write(
      `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
    );
  send({ role: "assistant", content });
  send({}, "stop");
  res.end("data: [DONE]\n\n");
});
server.listen(Number(process.env.STUB_PORT), "0.0.0.0");
