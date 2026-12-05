import assert from "node:assert/strict";
import test from "node:test";
import { analyzePageHtml } from "./competitor-website";

test("extracts on-page SEO and separates website service evidence from GBP data", () => {
  const page = analyzePageHtml(`
    <html lang="en"><head><title>Sprinkler &amp; irrigation repair</title>
      <meta NAME="Description" content="We repair sprinklers.">
      <link rel="canonical" href="/repair">
      <script type="application/ld+json">{"@graph":[{"@type":"Service","name":"Sprinkler Repair"}]}</script>
    </head><body><main>
      <h1>Sprinkler Repair</h1><h2>Broken heads</h2>
      <img src="head.png"><img src="decorative.png" alt="">
      <a href="/services/winterization">Winterization</a>
      <a href="https://example.org">Example</a>
    </main></body></html>`, "https://example.com/repair?ref=mobile", "noindex, follow");
  assert.equal(page.title, "Sprinkler & irrigation repair");
  assert.equal(page.metaDescription, "We repair sprinklers.");
  assert.equal(page.canonical, "https://example.com/repair");
  assert.equal(page.hasNoindex, true);
  assert.equal(page.h1Count, 1);
  assert.deepEqual(page.headings.h2, ["Broken heads"]);
  assert.equal(page.imagesMissingAlt, 1);
  assert.equal(page.externalLinks, 1);
  assert.deepEqual(page.serviceNames, ["Sprinkler Repair"]);
  assert.deepEqual(page.serviceLinks, [{ name: "Winterization", url: "https://example.com/services/winterization", source: "WEBSITE_SERVICE_LINK" }]);
});
