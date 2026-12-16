import test from "node:test";
import assert from "node:assert/strict";
import { customerListWhere } from "../queries";
import { normalizePhone } from "../../inbox/phone";

test("a formatted phone finds a newly saved contact without a paid invoice", () => {
  const saved = normalizePhone("(801) 555-0123");
  for (const search of ["(801) 555-0123", "+1 (801) 555-0123", "801-555-0123"]) {
    const where = customerListWhere("company", { search });
    assert.equal(where.companyId, "company");
    assert.equal(where.givingProgramOnly, undefined);
    assert.ok(Array.isArray(where.AND));
    assert.deepEqual(where.AND.slice(1), [{ status: "ACTIVE" }]);
    const terms = where.AND[0].OR ?? [];
    assert.ok(terms.some(({ phone }) => typeof phone === "object" && phone?.contains === saved.slice(-10)));
    assert.ok(terms.some(({ phones }) => {
      const phone = phones?.some?.phone;
      return typeof phone === "object" && phone?.contains === saved.slice(-10);
    }));
  }
});

test("scheduling can find existing Share the Cheer records without exposing them in default lists", () => {
  for (const search of ["Pat Sample", "pat@example.org", "8015550123"]) {
    const where = customerListWhere("company", { search, status: "ACTIVE" });
    assert.equal(where.companyId, "company");
    assert.equal(where.givingProgramOnly, undefined);
    assert.ok(Array.isArray(where.AND));
    assert.deepEqual(where.AND.slice(1), [{ status: "ACTIVE" }]);
  }
  assert.equal(customerListWhere("company").givingProgramOnly, false);
  assert.equal(customerListWhere("company", { search: "  ", segment: "CONTACTS" }).givingProgramOnly, false);
});

test("street searches do not match unrelated phone digits", () => {
  const where = customerListWhere("company", { search: "123 Main St" });
  assert.ok(Array.isArray(where.AND));
  assert.deepEqual(where.AND[0].OR?.filter(term => term.phone), [{ phone: { contains: "123 Main St" } }]);
});
