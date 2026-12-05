import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { CompetitorAnalysisDashboard } from "@/components/marketing/CompetitorAnalysisDashboard";

export default function MarketingCompetitorsPage() {
  return (
    <ContentArea>
      <PageHeader
        breadcrumb={["Marketing", "Competitor Analysis"]}
        title="Competitor Analysis"
        subtitle="Compare local competitors, audit their digital presence, and model GBP location coverage."
      />
      <CompetitorAnalysisDashboard />
    </ContentArea>
  );
}
