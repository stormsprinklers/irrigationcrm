import { TemplateWizard } from "@/components/maintenance-plans/TemplateWizard";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";

export default function NewMaintenancePlanTemplatePage() {
  return (
    <ContentArea className="max-w-3xl">
      <PageHeader breadcrumb={["Maintenance Plans", "Plan Options", "New"]} title="New plan option" />
      <TemplateWizard />
    </ContentArea>
  );
}
