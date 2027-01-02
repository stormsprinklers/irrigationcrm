"use client";
import { PlanDrafts } from "@/components/invoices/PlanDrafts";
import { CompactRowToggle } from "@/components/ui/CompactRowToggle";

import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useRecordList } from "@/components/ui/useRecordList";

import { useEffect, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { CustomerNameWithBadge } from "@/components/customers/CustomerNameWithBadge";
import { DeleteInvoiceDialog } from "@/components/invoices/DeleteInvoiceDialog";
import { InvoiceNotesDialog } from "@/components/invoices/InvoiceNotesDialog";
import { InvoiceDetailsDialog } from "@/components/invoices/InvoiceDetailsDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InvoiceReceiptDialog } from "@/components/invoices/InvoiceReceiptDialog";
import { IssueRefundDialog } from "@/components/invoices/IssueRefundDialog";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { canAccessInvoices, canIssueRefunds } from "@/lib/invoices/permissions";
import { useCompanyBrand } from "@/components/layout/CompanyBrandProvider";

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  status: string;
  total: number;
  amountPaid: number;
  balanceDue: number;
  publicToken: string;
  createdAt: string;
  customer: { id: string; name: string; doNotService?: boolean };
  visit?: { id: string; title: string } | null;
  maintenancePlanEnrollment?: { id: string; planName: string } | null;
};

export default function CustomerInvoicesPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const { brand } = useCompanyBrand();
  const role = session?.user?.role ?? "TECH";
  const canView = canAccessInvoices(role);
  const canRefund = canIssueRefunds(role);
  const { rows: invoices, search, setSearch, loading, failed, controls, statusFilter, setStatusFilter, reload: load } =
    useRecordList<InvoiceRow>("invoices", canView);
  const openOnly = statusFilter === "open";
  const [actingId, setActingId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<InvoiceRow | null>(null);
  const [refundInvoice, setRefundInvoice] = useState<InvoiceRow | null>(null);
  const [deleteInvoice, setDeleteInvoice] = useState<InvoiceRow | null>(null);
  const [voidInvoice, setVoidInvoice] = useState<InvoiceRow | null>(null);
  const [notesInvoice, setNotesInvoice] = useState<InvoiceRow | null>(null);
  const [viewInvoiceId, setViewInvoiceId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (status === "loading") return;
    if (!canView) router.replace("/customers");
  }, [status, canView, router]);

  async function handleAction(id: string, action: "send" | "remind" | "copy") {
    if (action === "copy") {
      const invoice = invoices.find((inv) => inv.id === id);
      if (!invoice) return;
      const payBase = (
        brand.customerBaseUrl ||
        process.env.NEXT_PUBLIC_PAY_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        window.location.origin
      ).replace(/\/$/, "");
      const payLink = `${payBase}/pay/${invoice.publicToken}`;
      await navigator.clipboard.writeText(payLink);
      toast.success("Pay link copied");
      return;
    }

    setActingId(id);
    try {
      const res = await fetch(`/api/invoices/${id}/${action}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        if (data.payUrl) {
          await navigator.clipboard.writeText(data.payUrl);
          toast.message(data.error, { description: "Pay link copied to clipboard." });
        } else {
          toast.error(data.error ?? "Action failed");
        }
        return;
      }
      toast.success(action === "send" ? "Invoice sent" : "Reminder sent");
      load();
    } catch {
      toast.error("Could not confirm the result. Check the invoice before retrying.");
    } finally {
      setActingId(null);
    }
  }

  async function confirmVoid() {
    if (!voidInvoice) return;
    setActingId(voidInvoice.id);
    try {
      const res = await fetch(`/api/invoices/${voidInvoice.id}/void`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Failed to void invoice");
        return;
      }
      toast.success("Invoice voided");
      setVoidInvoice(null);
      load();
    } catch {
      toast.error("Could not confirm the result. Check the invoice before retrying.");
    } finally {
      setActingId(null);
    }
  }

  async function confirmDelete(voidFirst: boolean) {
    if (!deleteInvoice) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/invoices/${deleteInvoice.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voidFirst }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Failed to delete invoice");
        return;
      }
      toast.success(voidFirst ? "Invoice voided and deleted" : "Invoice deleted");
      setDeleteInvoice(null);
      load();
    } catch {
      toast.error("Could not confirm the result. Check the invoice before retrying.");
    } finally {
      setDeleting(false);
    }
  }

  if (!canView) {
    return (
      <ContentArea>
        <PageHeader breadcrumb={["Customers", "Invoices"]} title="Invoices" />
        <p className="text-sm text-muted-foreground">You do not have access to invoices.</p>
      </ContentArea>
    );
  }

  return (
    <ContentArea>
      <PageHeader breadcrumb={["Customers", "Invoices"]} title={openOnly ? "Open invoices" : "Invoices"} />
      {role === "ADMIN" && <PlanDrafts onCreated={load} />}
      <button className="mb-2 text-sm underline" onClick={() => setStatusFilter(openOnly ? "" : "open")}>{openOnly ? "Show all invoices" : "Show open invoices"}</button>
      <div className="mb-4">
        <Input
          placeholder="Search invoices"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-sm"
        />
      </div>
      {controls}
      {failed ? null : loading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : invoices.length === 0 ? (
        <p className="text-sm text-muted-foreground">No invoices found.</p>
      ) : (
        <div className="rounded-lg border border-border bg-white">
          <Table className="compact-records invoice">
            <TableHeader>
              <TableRow>
                <TableHead>Invoice #</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Balance</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.map((invoice) => (
                <TableRow key={invoice.id}>
                  <TableCell data-label="Invoice">
                    <button
                      type="button"
                      className="font-medium text-primary hover:underline"
                      onClick={() => setViewInvoiceId(invoice.id)}
                    >
                      {invoice.invoiceNumber}
                    </button>
                  <CompactRowToggle label={invoice.invoiceNumber} /></TableCell>
                  <TableCell data-label="Customer">
                    <CustomerNameWithBadge
                      name={invoice.customer.name}
                      doNotService={invoice.customer.doNotService}
                    />
                  </TableCell>
                  <TableCell data-label="Status">
                    <Badge variant="outline">{invoice.status}</Badge>
                  </TableCell>
                  <TableCell data-label="Total">{formatCurrency(invoice.total)}</TableCell>
                  <TableCell data-label="Balance">{formatCurrency(invoice.balanceDue)}</TableCell>
                  <TableCell data-label="Created">{format(new Date(invoice.createdAt), "MMM d, yyyy")}</TableCell>
                  <TableCell data-label="Actions" className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline" disabled={actingId === invoice.id}
                          aria-label={`Actions for ${invoice.invoiceNumber}`}>Actions</Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                      {invoice.balanceDue > 0 &&
                      invoice.status !== "VOID" &&
                      invoice.status !== "REFUNDED" ? (
                        <>
                          {invoice.visit ? (
                            <DropdownMenuItem
                              onClick={() => setViewInvoiceId(invoice.id)}
                            >
                              Payment options
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem asChild>
                              <Link
                                href={`/pay/${invoice.publicToken}`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Take full payment
                              </Link>
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            disabled={actingId === invoice.id}
                            onClick={() => handleAction(invoice.id, "send")}
                          >
                            Send
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={actingId === invoice.id}
                            onClick={() => handleAction(invoice.id, "remind")}
                          >
                            Remind
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => setNotesInvoice(invoice)}
                          >
                            Notes
                          </DropdownMenuItem>
                        </>
                      ) : null}
                      {invoice.amountPaid === 0 && invoice.status !== "VOID" && invoice.status !== "REFUNDED" ? (
                        <DropdownMenuItem
                          disabled={actingId === invoice.id}
                          onClick={() => setVoidInvoice(invoice)}
                        >
                          Void
                        </DropdownMenuItem>
                      ) : null}
                      {invoice.visit ? (
                        <DropdownMenuItem asChild>
                          <Link href={`/visits/${invoice.visit.id}`}>Visit Details</Link>
                        </DropdownMenuItem>
                      ) : null}
                      {invoice.maintenancePlanEnrollment ? (
                        <DropdownMenuItem asChild>
                          <Link
                            href={`/maintenance-plans/enrollments/${invoice.maintenancePlanEnrollment.id}`}
                          >
                            Plan
                          </Link>
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        onClick={() => handleAction(invoice.id, "copy")}
                      >
                        Copy link
                      </DropdownMenuItem>
                      {invoice.status === "PAID" && <DropdownMenuItem onClick={() => setReceipt(invoice)}>Send receipt</DropdownMenuItem>}
                      {canRefund && invoice.status !== "VOID" && invoice.amountPaid > 0 && invoice.status !== "REFUNDED" ? (
                        <DropdownMenuItem
                          className="text-destructive hover:text-destructive"
                          onClick={() => setRefundInvoice(invoice)}
                        >
                          Refund
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteInvoice(invoice)}
                      >
                        Delete
                      </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <InvoiceDetailsDialog invoiceId={viewInvoiceId} onClose={() => setViewInvoiceId(null)} />
      {receipt && <InvoiceReceiptDialog invoiceId={receipt.id} invoiceNumber={receipt.invoiceNumber} onClose={() => setReceipt(null)} />}
      {refundInvoice ? (
        <IssueRefundDialog
          invoiceId={refundInvoice.id}
          invoiceNumber={refundInvoice.invoiceNumber}
          customerName={refundInvoice.customer.name}
          open
          onClose={() => setRefundInvoice(null)}
          onRefunded={() => load()}
        />
      ) : null}
      {notesInvoice ? (
        <InvoiceNotesDialog
          invoiceId={notesInvoice.id}
          invoiceNumber={notesInvoice.invoiceNumber}
          open
          onClose={() => setNotesInvoice(null)}
        />
      ) : null}
      {voidInvoice ? (
        <ConfirmDialog
          open
          title="Void this invoice?"
          description={`This marks invoice ${voidInvoice.invoiceNumber} as void. It cannot be collected after that.`}
          confirmLabel="Void invoice"
          confirmVariant="destructive"
          busy={actingId === voidInvoice.id}
          onConfirm={() => void confirmVoid()}
          onCancel={() => {
            if (actingId !== voidInvoice.id) setVoidInvoice(null);
          }}
        />
      ) : null}
      {deleteInvoice ? (
        <DeleteInvoiceDialog
          open
          invoiceNumber={deleteInvoice.invoiceNumber}
          loading={deleting}
          onClose={() => !deleting && setDeleteInvoice(null)}
          onConfirm={(voidFirst) => void confirmDelete(voidFirst)}
        />
      ) : null}
    </ContentArea>
  );
}
