import assert from "node:assert/strict";
import test from "node:test";
import {
  canApproveCustomerDeletion,
  canDeleteCustomers,
  canManageCustomers,
  canMergeCustomers,
} from "./permissions";

test("Only admins may delete customers", () => {
  assert.equal(canDeleteCustomers("ADMIN"), true);
  assert.equal(canDeleteCustomers("MANAGER"), false);
  assert.equal(canDeleteCustomers("CSR"), false);
  assert.equal(canManageCustomers("CSR"), false);
});

test("Only admins may merge customers", () => {
  assert.equal(canMergeCustomers("ADMIN"), true);
  assert.equal(canMergeCustomers("MANAGER"), false);
  assert.equal(canMergeCustomers("CSR"), false);
  assert.equal(canManageCustomers("CSR"), false);
  assert.equal(canMergeCustomers("TECH"), false);
});

test("only admins can approve deletion of customers with billing history", () => {
  assert.equal(canApproveCustomerDeletion("ADMIN"), true);
  assert.equal(canApproveCustomerDeletion("MANAGER"), false);
  assert.equal(canApproveCustomerDeletion("CSR"), false);
});
