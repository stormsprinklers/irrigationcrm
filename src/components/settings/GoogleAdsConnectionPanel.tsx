"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { Globe, Loader2, RefreshCw, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { GoogleAdsConnectionStatus, GoogleAdsCustomer } from "@/lib/google-ads/types";

async function readJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    const snippet = (await res.text()).slice(0, 120).replace(/\s+/g, " ");
    throw new Error(
      snippet.startsWith("<!DOCTYPE") || snippet.startsWith("<html")
        ? "Server returned HTML instead of JSON. Try signing in again or redeploy after env changes."
        : `Unexpected response (${res.status}): ${snippet}`
    );
  }
  return res.json() as Promise<T>;
}

export function GoogleAdsConnectionPanel() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<GoogleAdsConnectionStatus | null>(null);
  const [customers, setCustomers] = useState<GoogleAdsCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [settingUpPipeline, setSettingUpPipeline] = useState(false);
  const [pipelineIssue, setPipelineIssue] = useState<string | null>(null);

  const redirectUri =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/marketing/google-ads/callback`
      : "/api/marketing/google-ads/callback";

  const loadStatus = useCallback(async () => {
    const res = await fetch("/api/marketing/google-ads/status");
    if (!res.ok) return;
    setStatus(await readJsonResponse<GoogleAdsConnectionStatus>(res));
  }, []);

  const loadCustomers = useCallback(async () => {
    setLoadingCustomers(true);
    try {
      const res = await fetch("/api/marketing/google-ads/customers");
      const data = await readJsonResponse<{ customers?: GoogleAdsCustomer[]; error?: string }>(res);
      if (!res.ok) throw new Error(data.error ?? "Failed to load Google Ads accounts");
      setCustomers(data.customers ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load Google Ads accounts");
      setCustomers([]);
    } finally {
      setLoadingCustomers(false);
    }
  }, []);

  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (connected) toast.success("Google Ads connected");
    if (error) toast.error(decodeURIComponent(error), { duration: 10000 });
  }, [searchParams]);

  useEffect(() => {
    loadStatus()
      .catch(() => toast.error("Failed to load Google Ads status"))
      .finally(() => setLoading(false));
  }, [loadStatus]);

  useEffect(() => {
    if (!status?.connected) return;
    void loadCustomers();
  }, [status?.connected, loadCustomers]);

  async function saveCustomer(customer: GoogleAdsCustomer) {
    if (customer.manager) {
      toast.error("Select your client ads account, not the manager (MCC) account");
      return;
    }

    setSavingCustomer(true);
    try {
      const res = await fetch("/api/marketing/google-ads/customer", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: customer.id,
          customerName: customer.name,
          loginCustomerId: customer.suggestedLoginCustomerId,
        }),
      });
      const data = await readJsonResponse<{ error?: string; setupError?: string | null }>(res);
      setPipelineIssue(data.setupError ?? null);
      if (!res.ok) throw new Error(data.error ?? "Failed to save account");
      toast.success(
        customer.suggestedLoginCustomerId
          ? "Google Ads account saved (via manager account)"
          : "Google Ads account saved"
      );
      if (data.setupError) {
        toast.warning(`Account linked, but conversion setup needs attention: ${data.setupError}`, {
          duration: 10000,
        });
      }
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save account");
    } finally {
      setSavingCustomer(false);
    }
  }

  async function setupPipelineConversions() {
    setSettingUpPipeline(true);
    setPipelineIssue(null);
    try {
      const res = await fetch("/api/marketing/google-ads/pipeline-conversions", { method: "PUT" });
      const data = await readJsonResponse<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error ?? "Failed to configure conversion actions");
      await loadStatus();
      toast.success("Google pipeline conversion actions are ready");
    } catch (err) {
      setPipelineIssue(err instanceof Error ? err.message : "Could not validate conversion actions");
      toast.error(err instanceof Error ? err.message : "Failed to configure conversion actions", {
        duration: 10000,
      });
    } finally {
      setSettingUpPipeline(false);
    }
  }

  async function disconnect() {
    const res = await fetch("/api/marketing/google-ads", { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to disconnect");
      return;
    }
    setCustomers([]);
    await loadStatus();
    toast.success("Disconnected Google Ads");
  }

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading Google Ads...</p>;
  }

  if (!status) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          Could not load Google Ads status.
        </CardContent>
      </Card>
    );
  }

  if (!status.configured) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Globe className="h-5 w-5" />
            Google Ads
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            Set <code className="text-xs">GOOGLE_OAUTH_CLIENT_ID</code> and{" "}
            <code className="text-xs">GOOGLE_OAUTH_CLIENT_SECRET</code> in Vercel, then redeploy.
          </p>
          <p className="text-muted-foreground">
            Also add <code className="text-xs">GOOGLE_ADS_DEVELOPER_TOKEN</code> from your Google
            Ads API developer account.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!status.hasDeveloperToken) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Google Ads developer token</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            OAuth is configured, but <code className="text-xs">GOOGLE_ADS_DEVELOPER_TOKEN</code> is
            missing on the server. Add it in Vercel and redeploy before connecting.
          </p>
          <p className="text-xs">
            Redirect URI for OAuth: <code className="break-all">{redirectUri}</code>
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!status.connected) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Globe className="h-5 w-5" />
            Google Ads
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Connect the Google account that manages your Google Ads campaigns. After connecting,
            choose which customer account to report on in Marketing → Ads.
          </p>
          <Button asChild>
            <a href="/api/marketing/google-ads">Connect Google Ads</a>
          </Button>
          <p className="text-xs text-muted-foreground">
            OAuth redirect URI: <code className="break-all">{redirectUri}</code>
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Globe className="h-5 w-5" />
            Google Ads
          </CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {status.customerName ?? "Select your client Google Ads account"}
          </p>
          {status.loginCustomerId ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Manager (login-customer-id): {status.loginCustomerId}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">Connected</Badge>
          {status.connectedAt ? (
            <span className="text-xs text-muted-foreground">
              Since {format(new Date(status.connectedAt), "MMM d, yyyy")}
            </span>
          ) : null}
          <Button variant="outline" size="sm" asChild>
            <a href="/api/marketing/google-ads">Reconnect permissions</a>
          </Button>
          <Button variant="outline" size="sm" onClick={disconnect}>
            <Unplug className="mr-1 h-4 w-4" />
            Disconnect
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Pick the client ads account (not the manager). If a manager account sits above it, we
          store that MCC ID automatically for API calls.
        </p>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">Accessible accounts</p>
          <Button
            size="sm"
            variant="outline"
            disabled={loadingCustomers}
            onClick={() => void loadCustomers()}
          >
            <RefreshCw className={`mr-1 h-4 w-4 ${loadingCustomers ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
        {loadingCustomers ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading accounts...
          </div>
        ) : customers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No accessible Google Ads accounts found for this Google login.
          </p>
        ) : (
          customers.map((customer) => (
            <div
              key={customer.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
            >
              <div>
                <p className="font-medium">{customer.name}</p>
                {customer.lookupError && <p role="alert" className="text-sm text-destructive">{customer.lookupError}</p>}
                <p className="text-sm text-muted-foreground">
                  ID {customer.id}
                  {customer.lookupError ? " · Check access" : customer.manager ? " · Manager account" : " · Client account"}
                  {!customer.manager && customer.suggestedLoginCustomerId
                    ? ` · via MCC ${customer.suggestedLoginCustomerId}`
                    : ""}
                </p>
              </div>
              <Button
                size="sm"
                variant={status.customerId === customer.id ? "default" : "outline"}
                disabled={savingCustomer || customer.manager}
                title={
                  customer.manager
                    ? "Select the client account under this manager"
                    : undefined
                }
                onClick={() => void saveCustomer(customer)}
              >
                {customer.manager
                  ? "Manager"
                  : status.customerId === customer.id
                    ? "Selected"
                    : "Use this account"}
              </Button>
            </div>
          ))
        )}
        <div className="space-y-3 rounded-md border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">CRM sales pipeline conversions</p>
              <p className="text-xs text-muted-foreground">
                Data Manager sends Lead, Qualified, Converted, and Sold as separate actions.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Setup validates new conversions with Data Manager. Older events are held for review.
              </p>
            </div>
            <Badge variant={status.pipelineReady ? "success" : "outline"}>
              {status.pipelineReady ? (status.pipelineActions.lead?.startsWith("customers/") ? "Validated" : "Ready") :
                status.pipelineActions.lead?.startsWith("customers/") ? "Validation pending" : "Setup needed"}
            </Badge>
          </div>
          {pipelineIssue && <p role="alert" className="break-words text-sm text-destructive">{pipelineIssue}</p>}
          {status.pipelineReady ? (
            <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
              <span>Lead: {status.pipelineActions.lead}</span>
              <span>Qualified: {status.pipelineActions.qualified}</span>
              <span>Converted: {status.pipelineActions.converted}</span>
              <span>Sold: {status.pipelineActions.sold}</span>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={!status.customerId || settingUpPipeline}
              onClick={() => void setupPipelineConversions()}
            >
              {settingUpPipeline ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              Set up and validate actions
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
