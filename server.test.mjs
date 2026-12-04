import assert from "node:assert/strict";
import { once } from "node:events";
import { after, test } from "node:test";

process.env.PORT = "0";
const { server } = await import("./server.mjs");
if (!server.listening) await once(server, "listening");
const endpoint = `http://127.0.0.1:${server.address().port}/api/triage`;

after(() => new Promise((resolve, reject) => {
  server.closeAllConnections();
  server.close((error) => error ? reject(error) : resolve());
}));

async function post(body) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: response.status, body: await response.json() };
}

test("invalid input returns 400", async (t) => {
  const inputs = ["", "{", "null", "[]", "{}", '{"text":null}', '{"text":42}',
    '{"text":true}', '{"text":[]}', '{"text":{}}', '{"text":""}', '{"text":"  \\n\\t"}'];
  for (const input of inputs) {
    await t.test(JSON.stringify(input), async () => {
      assert.deepEqual(await post(input), { status: 400, body: { status: "invalid_input" } });
    });
  }
});

test("valid requests return a topic and a draft", async (t) => {
  for (const [text, topic] of [["Когда доставка?", "delivery"], ["Какая стоимость?", "pricing"], ["Здравствуйте", "other"]]) {
    await t.test(topic, async () => {
      const result = await post(JSON.stringify({ text }));
      assert.deepEqual(result, {
        status: 200,
        body: { status: "ready", topic, draft: "Спасибо за обращение. Уточним детали заявки." },
      });
    });
  }
});

test("model failures return manual review without a draft", async (t) => {
  for (const marker of ["error", "bad-json", "bad-topic", "empty-draft", "timeout"]) {
    await t.test(marker, async () => {
      const started = performance.now();
      const result = await post(JSON.stringify({ text: `[${marker}]` }));
      assert.deepEqual(result, {
        status: 200,
        body: { status: "manual_review", topic: null, draft: null },
      });
      if (marker === "timeout") {
        assert.ok(performance.now() - started < 900, "must stop waiting before the mock's 1200 ms delay");
      }
    });
  }
});
