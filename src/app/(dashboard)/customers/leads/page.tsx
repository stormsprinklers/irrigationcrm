"use client";
import { useCreateRecord } from "@/components/ui/useCreateRecord";

import { useRecordList } from "@/components/ui/useRecordList";

import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Plus } from "lucide-react";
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
import { formatPhoneDisplay } from "@/lib/inbox/phone";
import { TrackingDataDisclosure, type CustomerTrackingData } from "@/components/customers/TrackingDataDisclosure";

const STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "WON", "LOST", "SPAM"];

export default function CustomerLeadsPage() {
  const { rows: leads, search, setSearch, loading, failed, controls, statusFilter, setStatusFilter, reload } =
    useRecordList<{
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      source: string | null;
      status: string;
      assignedUser: { name: string } | null;
      convertedCustomer: { id: string; name: string } | null;
      createdAt: string;
    } & CustomerTrackingData>("leads");
  const [showForm, setShowForm] = useState(false);
  const [newLead, setNewLead] = useState({ name: "", phone: "", email: "", source: "" });

  const { createRecord, creating } = useCreateRecord("leads");
  async function createLead() {
    if (creating || !newLead.name.trim()) return;
    const id = await createRecord(JSON.stringify(newLead));
    if (!id) {
      toast.error("Could not confirm the lead. Retry with the same details.");
      return;
    }
    setNewLead({ name: "", phone: "", email: "", source: "" });
    setShowForm(false);
    reload();
    toast.success("Lead created");
  }

  async function convertLead(id: string) {
    const res = await fetch(`/api/leads/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "convert" }),
    }).catch(() => null);
    if (!res?.ok) {
      toast.error("Failed to convert lead");
      return;
    }
    const data = await res.json();
    toast.success(`Converted to customer ${data.customer.name}`);
    reload();
  }

  return (
    <ContentArea>
      <PageHeader
        breadcrumb={["Customers", "Leads"]}
        title="Leads"
        actions={
          <Button size="sm" onClick={() => setShowForm(!showForm)}>
            <Plus className="h-4 w-4" />
            New lead
          </Button>
        }
      />

      {showForm && (
        <div className="mb-4 grid max-w-xl grid-cols-2 gap-3 rounded-lg border border-border bg-white p-4">
          <Input disabled={creating} aria-label="Name" placeholder="Name" value={newLead.name} onChange={(e) => setNewLead({ ...newLead, name: e.target.value })} />
          <Input disabled={creating} aria-label="Phone" placeholder="Phone" value={newLead.phone} onChange={(e) => setNewLead({ ...newLead, phone: e.target.value })} />
          <Input disabled={creating} aria-label="Email" placeholder="Email" value={newLead.email} onChange={(e) => setNewLead({ ...newLead, email: e.target.value })} />
          <Input disabled={creating} aria-label="Source" placeholder="Source" value={newLead.source} onChange={(e) => setNewLead({ ...newLead, source: e.target.value })} />
          <Button disabled={creating || !newLead.name.trim()} onClick={createLead} className="col-span-2 w-fit">{creating ? "Creating..." : "Create lead"}</Button>
        </div>
      )}

      <div className="mb-4 flex gap-3">
        <Input placeholder="Search leads" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" />
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      {controls}
      {failed ? null : loading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : leads.length === 0 ? (
        <p className="text-sm text-muted-foreground">No leads found.</p>
      ) : (
        <div className="rounded-lg border border-border bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Assignee</TableHead>
                <TableHead>Created</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {leads.map((lead) => (
                <TableRow key={lead.id}>
                  <TableCell className="font-medium">
                    <Link
                      href={
                        lead.convertedCustomer
                          ? `/customers/${lead.convertedCustomer.id}`
                          : `/inbox/leads?leadId=${encodeURIComponent(lead.id)}`
                      }
                      className="text-primary hover:underline"
                    >
                      {lead.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm">
                      {lead.phone ? formatPhoneDisplay(lead.phone) : "—"}
                    </div>
                    <div className="text-xs text-muted-foreground">{lead.email ?? ""}</div>
                  </TableCell>
                  <TableCell className="min-w-64 align-top">
                    <div>{lead.source ?? "—"}</div>
                    <TrackingDataDisclosure data={lead} className="mt-2" />
                  </TableCell>
                  <TableCell><Badge variant="outline">{lead.status}</Badge></TableCell>
                  <TableCell>{lead.assignedUser?.name ?? "—"}</TableCell>
                  <TableCell>{format(new Date(lead.createdAt), "MMM d, yyyy")}</TableCell>
                  <TableCell>
                    {lead.convertedCustomer ? (
                      <Link href={`/customers/${lead.convertedCustomer.id}`} className="text-sm text-primary hover:underline">
                        View customer
                      </Link>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => convertLead(lead.id)}>Convert</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </ContentArea>
  );
}
