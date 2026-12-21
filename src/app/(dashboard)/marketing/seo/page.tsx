import { Suspense } from "react";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { SearchConsolePanel } from "@/components/marketing/SearchConsolePanel";
import { SeoRecommendationsPanel } from "@/components/marketing/SeoRecommendationsPanel";
import { SerpRankingPanel } from "@/components/marketing/SerpRankingPanel";
import { WebsiteAnalyticsPanel } from "@/components/marketing/WebsiteAnalyticsPanel";
import { MarketingPdfExport } from "@/components/marketing/MarketingPdfExport";
import { TechnicalSeoPanel } from "@/components/marketing/TechnicalSeoPanel";
import { CityComparison } from "@/components/marketing/CityComparison";

export default function MarketingSeoPage() {
  return (
    <ContentArea>
      <PageHeader
        breadcrumb={["Marketing", "SEO"]}
        title="SEO"
        subtitle="Organic search visibility, rankings, and site health."
        actions={<MarketingPdfExport kind="seo" defaultDays={30} />}
      />

      <div className="mb-8 grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading website analytics...</p>}>
          <WebsiteAnalyticsPanel />
        </Suspense>
        <aside className="min-w-0"><SerpRankingPanel variant="organic" compact /></aside>
      </div>

      <CityComparison />
      <TechnicalSeoPanel />
      <div className="mb-8">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading Search Console...</p>}>
          <SearchConsolePanel />
        </Suspense>
      </div>
      <SeoRecommendationsPanel />
    </ContentArea>
  );
}
