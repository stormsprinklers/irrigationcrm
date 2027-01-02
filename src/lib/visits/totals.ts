import { Prisma, type DiscountType } from "@prisma/client";

type LineItemLike = { quantity: unknown; unitPrice: unknown; total: unknown };
type DiscountLike = { type: DiscountType; amount: unknown };

export function toNumber(value: unknown) {
  return typeof value === "number" ? value : Number(value);
}

const Decimal = Prisma.Decimal;
const money = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export function computeLineItemTotal(quantity: number, unitPrice: number) {
  return money(new Decimal(quantity).times(unitPrice)).toNumber();
}

export function sumLineItems(items: LineItemLike[]) {
  return items.reduce((sum, item) => sum.plus(toNumber(item.total)), new Decimal(0)).toNumber();
}

export function sumDiscounts(subtotal: number, discounts: DiscountLike[]) {
  const combined = discounts.reduce((sum, discount) => {
    const amount = new Decimal(toNumber(discount.amount));
    return sum.plus(discount.type === "PERCENT" ? amount.times(subtotal).div(100) : amount);
  }, new Decimal(0));
  return money(combined).toNumber();
}

export function computeTotals(subtotal: number, discountTotal: number, tax = 0) {
  const base = money(new Decimal(subtotal));
  const discount = money(new Decimal(discountTotal));
  const taxes = money(new Decimal(tax));
  return {
    subtotal: base.toNumber(),
    discountTotal: discount.toNumber(),
    tax: taxes.toNumber(),
    total: Math.max(0, base.minus(discount).plus(taxes).toNumber()),
  };
}
