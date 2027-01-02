"use client";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { CategoryCard } from "@/components/price-book/CategoryCard";
import { PriceBookItemDialog } from "@/components/price-book/PriceBookItemDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { canManagePriceBook } from "@/lib/price-book/permissions";
import type { PriceBookCategoryDTO, PriceBookItemDTO } from "@/lib/price-book/types";
import { blobProxyUrl } from "@/lib/blob/urls";

type Props = { categoryId: string };

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

export function PriceBookCategoryView({ categoryId }: Props) {
  const [decision, setDecision] = useState<{ warning: string; answer: (yes: boolean) => void } | null>(null);
  function ask(warning: string) {
    return new Promise<boolean>(answer => setDecision({ warning, answer }));
  }
  function decide(yes: boolean) {
    decision?.answer(yes);
    setDecision(null);
  }
  const router = useRouter();
  const { data: session } = useSession();
  const canManage = canManagePriceBook(session?.user?.role);
  const [category, setCategory] = useState<
    (PriceBookCategoryDTO & {
      parent?: { id: string; name: string } | null;
      children?: PriceBookCategoryDTO[];
    }) | null
  >(null);
  const [items, setItems] = useState<PriceBookItemDTO[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<PriceBookItemDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const load = useCallback(async () => {
    const [catRes, itemRes] = await Promise.all([
      fetch(`/api/price-book/categories/${categoryId}`),
      fetch(`/api/price-book/items?categoryId=${categoryId}&activeOnly=false`),
    ]);
    if (catRes.ok) setCategory(await catRes.json());
    if (itemRes.ok) {
      const nextItems = (await itemRes.json()) as PriceBookItemDTO[];
      setItems(nextItems);
      setSelectedIds((current) => {
        const availableIds = new Set(nextItems.map((item) => item.id));
        return new Set([...current].filter((id) => availableIds.has(id)));
      });
    }
  }, [categoryId]);

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, [load]);

  async function createSubcategory() {
    if (!category) return;
    const name = prompt("Subcategory name");
    if (!name?.trim()) return;
    const res = await fetch("/api/price-book/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), type: category.type, parentId: category.id }),
    });
    if (!res.ok) {
      toast.error("Failed to create subcategory");
      return;
    }
    toast.success("Subcategory created");
    await load();
  }

  async function renameCategory() {
    if (!category) return;
    const name = prompt("Rename category", category.name);
    if (!name?.trim() || name.trim() === category.name) return;
    const res = await fetch(`/api/price-book/categories/${category.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim() }),
    });
    if (!res.ok) {
      toast.error("Failed to rename category");
      return;
    }
    toast.success("Category renamed");
    await load();
  }

  async function deleteCategory() {
    if (!category) return;
    const itemCount = items.length;
    const childCount = category.children?.length ?? 0;
    const warning =
      itemCount || childCount
        ? `Delete “${category.name}”? This permanently removes ${itemCount} item(s) and ${childCount} subcategory(ies).`
        : `Delete “${category.name}”?`;
    if (!await ask(warning)) return;
    const res = await fetch(`/api/price-book/categories/${category.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to delete category");
      return;
    }
    toast.success("Category deleted");
    const backHref = category.type === "MATERIAL" ? "/price-book/materials" : "/price-book";
    router.push(category.parent ? `/price-book/categories/${category.parent.id}` : backHref);
  }

  async function renameChild(child: PriceBookCategoryDTO) {
    const name = prompt("Rename subcategory", child.name);
    if (!name?.trim() || name.trim() === child.name) return;
    const res = await fetch(`/api/price-book/categories/${child.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim() }),
    });
    if (!res.ok) {
      toast.error("Failed to rename subcategory");
      return;
    }
    toast.success("Subcategory renamed");
    await load();
  }

  async function deleteChild(child: PriceBookCategoryDTO) {
    const itemCount = child._count?.items ?? 0;
    const childCount = child._count?.children ?? 0;
    const warning =
      itemCount || childCount
        ? `Delete “${child.name}”? This permanently removes ${itemCount} item(s) and ${childCount} subcategory(ies).`
        : `Delete “${child.name}”?`;
    if (!await ask(warning)) return;
    const res = await fetch(`/api/price-book/categories/${child.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to delete subcategory");
      return;
    }
    toast.success("Subcategory deleted");
    await load();
  }

  async function duplicateItem(item: PriceBookItemDTO) {
    const res = await fetch(`/api/price-book/items/${item.id}/duplicate`, { method: "POST" });
    if (!res.ok) {
      toast.error("Failed to duplicate item");
      return;
    }
    toast.success("Item duplicated");
    await load();
  }

  async function removeItem(item: PriceBookItemDTO) {
    const warning = item.active
      ? `Remove “${item.name}”? It will be deactivated and hidden from new estimates.`
      : `Permanently delete “${item.name}”? Existing estimates and visits will keep their copied pricing details. This cannot be undone.`;
    if (!await ask(warning)) {
      return;
    }
    const res = await fetch(`/api/price-book/items/${item.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error(item.active ? "Failed to remove item" : "Failed to permanently delete item");
      return;
    }
    toast.success(item.active ? "Item moved to inactive" : "Item permanently deleted");
    await load();
  }

  function toggleItem(itemId: string, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelectedIds(checked ? new Set(items.map((item) => item.id)) : new Set());
  }

  async function deleteSelectedItems() {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const noun = ids.length === 1 ? "item" : "items";
    if (
      !await ask(
        `Permanently delete ${ids.length} selected ${noun}? Existing estimates and visits will keep their copied pricing details. This cannot be undone.`
      )
    ) {
      return;
    }

    setBulkDeleting(true);
    try {
      const res = await fetch("/api/price-book/items", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const data = (await res.json().catch(() => ({}))) as { deleted?: number; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Failed to delete selected items");
        return;
      }
      toast.success(`${data.deleted ?? ids.length} ${noun} permanently deleted`);
      setSelectedIds(new Set());
      await load();
    } finally {
      setBulkDeleting(false);
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading category...</p>;
  if (!category) return <p className="text-sm text-muted-foreground">Category not found.</p>;

  const backHref = category.type === "MATERIAL" ? "/price-book/materials" : "/price-book";
  const itemLabel = category.type === "SERVICE" ? "service" : "material";

  return (
    <div className="space-y-6">
      <ConfirmDialog open={Boolean(decision)} title="Confirm removal" description={decision?.warning ?? ""}
        confirmVariant="destructive" confirmLabel="Remove" onConfirm={() => decide(true)} onCancel={() => decide(false)} />
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-2" asChild>
          <Link href={category.parent ? `/price-book/categories/${category.parent.id}` : backHref}>
            <ArrowLeft className="h-4 w-4" />
            Back to {category.parent?.name ?? (category.type === "MATERIAL" ? "materials" : "services")}
          </Link>
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold">{category.name}</h1>
              <Badge variant="outline">{category.type === "SERVICE" ? "Service" : "Material"}</Badge>
            </div>
            {category.parent ? (
              <p className="mt-1 text-sm text-muted-foreground">Under {category.parent.name}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {canManage ? (
              <>
                <Button variant="outline" size="sm" onClick={() => void renameCategory()}>
                  <Pencil className="h-4 w-4" />
                  Rename
                </Button>
                <Button variant="outline" size="sm" onClick={() => void deleteCategory()}>
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
                <Button variant="outline" size="sm" onClick={createSubcategory}>
                  <Plus className="h-4 w-4" />
                  Subcategory
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingItem(null);
                    setDialogOpen(true);
                  }}
                >
                  <Plus className="h-4 w-4" />
                  Add {itemLabel}
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {(category.children?.length ?? 0) > 0 && (
        <div>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Subcategories
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {category.children?.map((child) => (
              <CategoryCard
                key={child.id}
                category={child}
                href={`/price-book/categories/${child.id}`}
                onRename={canManage ? () => void renameChild(child) : undefined}
                onDelete={canManage ? () => void deleteChild(child) : undefined}
              />
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {category.type === "SERVICE" ? "Services" : "Materials"}
          </h2>
          {canManage && selectedIds.size > 0 ? (
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">{selectedIds.size} selected</span>
              <Button
                variant="destructive"
                size="sm"
                disabled={bulkDeleting}
                onClick={() => void deleteSelectedItems()}
              >
                <Trash2 className="h-4 w-4" />
                {bulkDeleting ? "Deleting..." : "Delete selected"}
              </Button>
            </div>
          ) : null}
        </div>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No items in this category yet.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  {canManage ? (
                    <th className="w-10 px-4 py-2">
                      <Checkbox
                        aria-label="Select all price book items"
                        checked={
                          items.length > 0 && selectedIds.size === items.length
                            ? true
                            : selectedIds.size > 0
                              ? "indeterminate"
                              : false
                        }
                        onCheckedChange={(checked) => toggleAll(checked === true)}
                      />
                    </th>
                  ) : null}
                  <th className="w-[4.5rem] px-4 py-2 font-medium" aria-label="Photo" />
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="px-4 py-2 font-medium">SKU</th>
                  <th className="px-4 py-2 font-medium">Price</th>
                  <th className="px-4 py-2 font-medium">{category?.type==="SERVICE"?"Target cost":"Cost"}</th>
                  <th className="px-4 py-2 font-medium">Unit</th>
                  {category.type === "SERVICE" && <th className="px-4 py-2 font-medium">Labor</th>}
                  {canManage ? <th className="px-4 py-2" /> : null}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-t">
                    {canManage ? (
                      <td className="px-4 py-3">
                        <Checkbox
                          aria-label={`Select ${item.name}`}
                          checked={selectedIds.has(item.id)}
                          onCheckedChange={(checked) => toggleItem(item.id, checked === true)}
                        />
                      </td>
                    ) : null}
                    <td className="min-w-[4.5rem] px-4 py-3">
                      {item.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={blobProxyUrl(item.imageUrl)}
                          alt=""
                          className="aspect-square size-10 min-w-10 rounded object-cover"
                        />
                      ) : (
                        <div className="h-10 w-10 rounded bg-muted" />
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{item.name}</p>
                      {item.description ? (
                        <p className="line-clamp-1 text-xs text-muted-foreground">{item.description}</p>
                      ) : null}
                      {!item.active && <Badge variant="outline">Inactive</Badge>}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {item.sku ?? "—"}
                      {item.difficultyLevel != null && <div>Difficulty {item.difficultyLevel}</div>}
                    </td>
                    <td className="px-4 py-3">{formatCurrency(item.unitPrice)}</td>
                    <td className="px-4 py-3">
                      {item.unitCost != null ? formatCurrency(item.unitCost) : "—"}
                    </td>
                    <td className="px-4 py-3">{item.unit}</td>
                    {category.type === "SERVICE" && (
                      <td className="px-4 py-3 text-muted-foreground">
                        {item.laborRatePreset
                          ? `${item.laborRatePreset.name}${item.laborHours ? ` × ${item.laborHours}h` : ""}`
                          : item.materials?.length
                            ? `${item.materials.length} material(s)`
                            : "—"}
                      </td>
                    )}
                    {canManage ? (
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Edit item"
                            onClick={() => {
                              setEditingItem(item);
                              setDialogOpen(true);
                            }}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Duplicate item"
                            onClick={() => void duplicateItem(item)}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={item.active ? "Move item to inactive" : "Permanently delete item"}
                            title={item.active ? "Move to inactive" : "Permanently delete"}
                            onClick={() => void removeItem(item)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canManage ? (
        <PriceBookItemDialog
          open={dialogOpen}
          type={category.type}
          categoryId={category.id}
          item={editingItem}
          onClose={() => {
            setDialogOpen(false);
            setEditingItem(null);
          }}
          onSaved={load}
        />
      ) : null}
    </div>
  );
}
