"use client";

import { useState } from "react";
import { AccountSettingsDialog } from "@/components/layout/AccountSettingsDialog";
import { Button } from "@/components/ui/button";

export default function AccountPage() {
  const [open, setOpen] = useState(true);
  return (
    <main className="p-6">
      <Button onClick={() => setOpen(true)}>Account settings</Button>
      <AccountSettingsDialog open={open} onClose={() => setOpen(false)} />
    </main>
  );
}
