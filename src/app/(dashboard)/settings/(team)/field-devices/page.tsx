import { FieldDeviceMap } from "@/components/settings/field-devices/FieldDeviceMap";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";

export default function FieldDevicesSettingsPage() {
  return (
    <ContentArea className="max-w-6xl">
      <PageHeader
        title="Field devices"
        subtitle="Last reported location of signed-in iPads."
      />
      <FieldDeviceMap />
    </ContentArea>
  );
}
