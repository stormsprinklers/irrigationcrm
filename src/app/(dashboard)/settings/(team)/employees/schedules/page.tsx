import { TeamWorkHoursPanel } from "@/components/settings/employees/TeamWorkHoursPanel";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";

export default function EmployeeWorkHoursSettingsPage() {
  return (
    <ContentArea className="max-w-4xl">
      <PageHeader
        title="Work hours"
        subtitle="Customers cannot book off-hours."
      />
      <TeamWorkHoursPanel />
    </ContentArea>
  );
}
