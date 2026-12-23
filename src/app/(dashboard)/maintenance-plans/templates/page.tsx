"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency } from "@/lib/maintenance-plans/format";
import type { MaintenancePlanTemplateDTO } from "@/lib/maintenance-plans/types";

export default function MaintenancePlanTemplatesPage() {
  const [templates, setTemplates] = useState<MaintenancePlanTemplateDTO[]>([]);
  const [sales,setSales]=useState<{id:string;staff:string;plan:string;commission:number;date:string}[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await fetch("/api/maintenance-plans/templates");
    if (res.ok) {
      const data = await res.json();
      setSales(data.sales??[]);
      setTemplates(data.templates ?? []);
    }
  }, []);

  useEffect(() => {
    load()
      .catch(() => toast.error("Failed to load options"))
      .finally(() => setLoading(false));
  }, [load]);

  return (
    <ContentArea className="max-w-5xl">
      <PageHeader
        breadcrumb={["Maintenance Plans", "Plan Options"]}
        title="Plan Options"
        actions={
          <Button asChild>
            <Link href="/maintenance-plans/templates/new">
              <Plus className="h-4 w-4" />
              New option
            </Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading options...</p>
          ) : templates.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted-foreground">No options yet.</p>
              <Button className="mt-4" asChild>
                <Link href="/maintenance-plans/templates/new">Create your first option</Link>
              </Button>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Visits</TableHead>
                  <TableHead>Enrollments</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templates.map((template) => (
                  <TableRow key={template.id}>
                    <TableCell>
                      <Link
                        href={`/maintenance-plans/templates/${template.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {template.name}
                      </Link>
                    </TableCell>
                    <TableCell>{formatCurrency(template.basePrice)}</TableCell>
                    <TableCell>{template.visitTemplates.length}</TableCell>
                    <TableCell>{template.enrollmentCount ?? 0}</TableCell>
                    <TableCell>
                      <Badge variant={template.active ? "default" : "outline"}>
                        {template.active ? "Active" : "Inactive"}
                      </Badge>
                      <button className="ml-3 text-sm underline" onClick={async()=>{
                        const response=await fetch("/api/maintenance-plans/templates/"+template.id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({active:!template.active})});
                        if(!response.ok)return toast.error("Unable to change availability");
                        setTemplates(rows=>rows.map(row=>row.id===template.id?{...row,active:!template.active}:row))
                      }}>{template.active?"Deactivate":"Reactivate"}</button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {sales.length>0&&<Card className="mt-4 p-5"><h2 className="font-semibold">Sales commissions · active plans</h2>
        {sales.map(s=><div key={s.id} className="grid grid-cols-2 gap-2 border-b py-3 text-sm sm:grid-cols-4">
          <span>{new Date(s.date).toLocaleDateString()}</span><span>{s.staff}</span><span>{s.plan}</span><strong>{formatCurrency(s.commission)}</strong>
        </div>)}</Card>}
    </ContentArea>
  );
}
