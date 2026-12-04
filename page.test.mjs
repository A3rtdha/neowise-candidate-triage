import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

function loadPage(fetch) {
  const fields = {};
  for (const id of ["message", "topic", "draft", "status", "result"]) {
    fields[`#${id}`] = { value: "", textContent: "", hidden: id === "result" };
  }
  let submit;
  fields.form = { addEventListener: (event, handler) => { submit = handler; } };
  runInNewContext(script, {
    document: { querySelector: (selector) => fields[selector] },
    fetch,
  });
  return {
    fields,
    submit(text) {
      fields["#message"].value = text;
      return submit({ preventDefault() {} });
    },
  };
}

function response(body) {
  return { ok: true, status: 200, json: async () => body };
}

const ready = { status: "ready", topic: "delivery", draft: "Доставим завтра." };
const manualReview = { status: "manual_review", topic: null, draft: null };

test("manual review clears the previous result and keeps the original request", async () => {
  const replies = [ready, manualReview];
  const page = loadPage(async () => response(replies.shift()));
  await page.submit("Когда доставка?");
  assert.equal(page.fields["#draft"].value, ready.draft);

  const pending = page.submit("Новая заявка [error]");
  assert.equal(page.fields["#draft"].value, "");
  await pending;
  assert.equal(page.fields["#draft"].value, "");
  assert.equal(page.fields["#topic"].value, "");
  assert.equal(page.fields["#result"].hidden, false);
  assert.equal(page.fields["#message"].value, "Новая заявка [error]");
  assert.match(page.fields["#status"].textContent, /вручную/);
});

test("a network failure offers manual review", async () => {
  const page = loadPage(async () => { throw new TypeError("Failed to fetch"); });
  await page.submit("Заявка");
  assert.equal(page.fields["#result"].hidden, false);
  assert.equal(page.fields["#draft"].value, "");
  assert.match(page.fields["#status"].textContent, /вручную/);
});

test("blank input clears the previous draft without calling the API", async () => {
  let calls = 0;
  const page = loadPage(async () => { calls += 1; return response(ready); });
  await page.submit("Заявка");
  await page.submit(" \n\t");
  assert.equal(calls, 1);
  assert.equal(page.fields["#draft"].value, "");
  assert.equal(page.fields["#result"].hidden, true);
  assert.equal(page.fields["#status"].textContent, "Введите текст заявки.");
});

test("a late response or error cannot overwrite a newer result", async (t) => {
  for (const outcome of ["response", "error"]) {
    await t.test(outcome, async () => {
      const requests = [];
      const page = loadPage(() => new Promise((resolve, reject) => {
        requests.push({ resolve, reject });
      }));
      const first = page.submit("Первая заявка");
      const second = page.submit("Вторая заявка");
      requests[1].resolve(response(ready));
      await second;
      if (outcome === "error") {
        requests[0].reject(new TypeError("Failed to fetch"));
      } else {
        requests[0].resolve(response(manualReview));
      }
      await first;
      assert.equal(page.fields["#draft"].value, ready.draft);
      assert.equal(page.fields["#topic"].value, ready.topic);
      assert.equal(page.fields["#result"].hidden, false);
      assert.match(page.fields["#status"].textContent, /Черновик готов/);
    });
  }
});
