import assert from "node:assert/strict";
import test from "node:test";
import { changedUrls, pageCheck, sitemapUrls } from "../technical-seo";

const root = "https://www.stormsprinklers.com";
const url = root + "/about";
const sitemap = (loc: string) => `<urlset><url><loc>${loc}</loc></url></urlset>`;
const page = `<title>About</title><meta name="description" content="Our team">
  <link rel="canonical" href="/about"><main>About Storm</main><script>build123</script>`;

test("only public production URLs in complete sitemaps qualify", () => {
  assert.deepEqual(sitemapUrls(sitemap(url)), [url]);
  for (const bad of ["https://example.org/", root + "/api/leads", root + "/admin-console/", url + "?person=1"]) {
    assert.throws(() => sitemapUrls(sitemap(bad)));
  }
  assert.throws(() => sitemapUrls(sitemap(url).slice(0, -2)));
});

test("page changes exclude build churn and detect content and schema edits", () => {
  const hash = pageCheck(page, url);
  assert.equal(pageCheck(page.replace("build123", "build456"), url), hash);
  assert.notEqual(pageCheck(page.replace("Our team", "Staff"), url), hash);
  assert.notEqual(pageCheck(page + '<script type="application/ld+json">{"@type":"WebPage"}</script>', url), hash);
  assert.throws(() => pageCheck(page, url, "noindex"));
  assert.throws(() => pageCheck(page, root + "/other"));
});

test("replay excludes accepted URLs and retries changes or confirmed deletions", () => {
  const before = { a: "a", b: "b", c: "c", unavailable: "d" };
  const after = { a: "a", b: "new", c: "removed", added: "x" };
  assert.deepEqual(changedUrls(before, after), ["b", "c", "added"]);
  assert.deepEqual(changedUrls(after, after), []);
});

test("rejects counties entered as a single city in service schema", () => {
  const service = (areaServed: unknown) => page + '<script type="application/ld+json">' +
    JSON.stringify({"@type":"Service",provider:{"@id":root+"/#organization"},areaServed}) + '</script>';
  assert.throws(() => pageCheck(service({"@type":"City",name:"Utah and Salt Lake Counties, Utah"}), url), /counties/);
  pageCheck(service({"@type":"City",name:"Orem"}),url);
  pageCheck(service(["Utah County","Salt Lake County"].map(name=>({"@type":"AdministrativeArea",name}))),url);
});
