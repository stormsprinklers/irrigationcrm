"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Calendar, ChevronDown, FileText, Plus, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { createDraftVisit } from "@/lib/schedule/create-draft";
import { useHolidayLightingFeatures } from "@/components/layout/CompanyBrandProvider";
import { holidayEstimateWizardUrl } from "@/lib/holiday-lighting/routes";
import { AddCustomerQuickDialog } from "@/components/customers/AddCustomerQuickDialog";

export function NewMenu() {
  const router = useRouter();
  const { enabled: holidayLightingEnabled } = useHolidayLightingFeatures();
  const openingVisit = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [visitOpen, setVisitOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);

  async function runCreate(action: () => Promise<void>) {
    if (creating) return;
    setCreating(true);
    try {
      await action();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create");
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="dark" size="sm" className="rounded-full px-4" disabled={creating}>
            <Plus className="h-4 w-4" />
            {creating ? "Creating…" : "New"}
            <ChevronDown className="h-3.5 w-3.5 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48" onCloseAutoFocus={event => {
          if (!openingVisit.current) return;
          event.preventDefault();
          openingVisit.current = false;
          trigger.current?.focus();
          setVisitOpen(true);
        }}>
          <DropdownMenuItem disabled={creating} onSelect={() => setCustomerOpen(true)}>
            <UserPlus />
            New customer
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={creating}
            onSelect={() => { openingVisit.current = true; }}
          >
            <Calendar />
            New visit
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={creating}
            onSelect={() =>
              router.push(
                holidayLightingEnabled ? holidayEstimateWizardUrl() : "/estimates/new"
              )
            }
          >
            <FileText />
            New estimate
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={visitOpen}
        title="New unscheduled visit"
        description="Save a draft to start entering visit details."
        confirmLabel="Save draft"
        busy={creating}
        onCancel={() => setVisitOpen(false)}
        onConfirm={() => void runCreate(async () => {
          const visit = await createDraftVisit();
          setVisitOpen(false);
          router.push(`/visits/${visit.id}`);
        })}
      />
      <AddCustomerQuickDialog
        open={customerOpen}
        onClose={() => setCustomerOpen(false)}
        onCreated={(customer) => router.push(`/customers/${customer.id}`)}
      />
    </>
  );
}
