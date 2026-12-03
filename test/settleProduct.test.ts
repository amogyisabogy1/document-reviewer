// Upload metadata: the product code is settled in code, so a person never has to pick a product the list cannot hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { settleProduct } from "../src/model/metadata.ts";

const known = [
  { code: "SPINRAZA", name: "Spinraza (nusinersen) injection", applications: ["NDA 209531"] },
  { code: "BLA761308", name: "SHR-1210 injection", applications: ["BLA 761308"] },
];

test("a known code is kept, with the library's name", () => {
  assert.deepEqual(settleProduct({ product: "nusinersen", productCode: "SPINRAZA" }, known),
    { product: "Spinraza (nusinersen) injection", productCode: "SPINRAZA", isNew: false });
});

test("an application number that belongs to a known product picks that product", () => {
  assert.deepEqual(settleProduct({ product: "Spinraza", productCode: null, applicationNumber: "NDA209531" }, known),
    { product: "Spinraza (nusinersen) injection", productCode: "SPINRAZA", isNew: false });
});

test("a new product gets a code from its application number", () => {
  assert.deepEqual(settleProduct({ product: "semaglutide injection", productCode: null, applicationNumber: "BLA 761326" }, known),
    { product: "semaglutide injection", productCode: "BLA761326", isNew: true });
});

test("without an application number the code comes from the name; a code already in the library is that product", () => {
  assert.deepEqual(settleProduct({ product: "Wegovy (semaglutide) injection", productCode: null }, known),
    { product: "Wegovy (semaglutide) injection", productCode: "WEGOVY-INJECTION", isNew: true });
  assert.deepEqual(settleProduct({ product: "Spinraza", productCode: null }, known),
    { product: "Spinraza (nusinersen) injection", productCode: "SPINRAZA", isNew: false });
});

test("no product named: nothing is invented", () => {
  assert.deepEqual(settleProduct({ product: null, productCode: null }, known), { product: null, productCode: null, isNew: false });
});

test("a known product whose applications do not include the document's is rejected (Novo letter filed as Gvoke)", () => {
  const lib = [...known, { code: "NDA212097", name: "Gvoke (glucagon) injection", applications: ["NDA 212097"] }];
  assert.deepEqual(settleProduct({ product: "Gvoke (glucagon) injection", productCode: "NDA212097", applicationNumber: "BLA 761326" }, lib),
    { product: "BLA 761326", productCode: "BLA761326", isNew: true });
  assert.deepEqual(settleProduct({ product: "NNC0148-0287 injection", productCode: "NDA212097", applicationNumber: "BLA 761326" }, lib),
    { product: "NNC0148-0287 injection", productCode: "BLA761326", isNew: true });
});

import { reconcileBatch } from "../src/model/metadata.ts";

test("one upload: report and SmPC naming the product differently are merged; same-type documents are not", () => {
  const items = [
    { docType: "assessment-report-quality", product: "ribociclib succinate", productCode: "RIBOCICLIB-SUCCINATE", isNew: true, text: "...development of Kisqali and other tablet products..." },
    { docType: "product-information", product: "Kisqali", productCode: "KISQALI", isNew: true, text: "6.1 List of excipients ... Kisqali 200 mg" },
  ];
  reconcileBatch(items);
  assert.equal(items[0].productCode, items[1].productCode);
  assert.equal(items[0].productCode, "KISQALI");
  const letters = [
    { docType: "ha-letter", product: "insulin icodec", productCode: "BLA761326", isNew: true, text: "insulin aspart was mentioned" },
    { docType: "ha-letter", product: "insulin aspart", productCode: "BLA999999", isNew: true, text: "insulin icodec was mentioned" },
  ];
  reconcileBatch(letters);
  assert.notEqual(letters[0].productCode, letters[1].productCode);
});
