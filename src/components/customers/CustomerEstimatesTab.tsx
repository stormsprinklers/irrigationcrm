"use client";

import { format } from "date-fns";
import { Eye, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TabsContent } from "@/components/ui/tabs";
import { formatCurrency } from "@/lib/maintenance-plans/format";

export type CustomerEstimateRow = {
  id: string;
  estimateNumber?: string | null;
  displayNumber?: string | null;
  status: string;
  total: number;
  createdAt: string;
};

export function CustomerEstimatesTab({ estimates, createEstimate, holidayFeaturesLoading }: {
  estimates: CustomerEstimateRow[];
  createEstimate: () => void;
  holidayFeaturesLoading: boolean;
}) {
  const router = useRouter();
  return (
    <TabsContent value="estimates" className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={createEstimate} disabled={holidayFeaturesLoading}>
          <Plus className="h-4 w-4" />
          Create estimate
        </Button>
      </div>
      <Card>
        <CardContent className="pt-6">
          {estimates.length === 0 ? (
            <p className="text-sm text-muted-foreground">No estimates yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Estimate</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {estimates.map((estimate) => {
                  const estimateUrl = `/estimates/${estimate.id}`;
                  const estimateLabel =
                    estimate.displayNumber ?? estimate.estimateNumber ?? "Estimate";
                  return (
                  <TableRow
                    key={estimate.id}
                    role="link"
                    tabIndex={0}
                    aria-label={`View ${estimateLabel}`}
                    className="cursor-pointer"
                    onClick={() => router.push(estimateUrl)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      router.push(estimateUrl);
                    }}
                  >
                    <TableCell className="font-medium text-primary">
                      {estimateLabel}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{estimate.status}</Badge>
                    </TableCell>
                    <TableCell>{formatCurrency(estimate.total)}</TableCell>
                    <TableCell>{format(new Date(estimate.createdAt), "MMM d, yyyy")}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={(event) => {
                          event.stopPropagation();
                          router.push(estimateUrl);
                        }}
                      >
                        <Eye className="h-4 w-4" />
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </TabsContent>
  );
}
