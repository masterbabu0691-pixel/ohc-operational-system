// Smart Report Automation – bulk X-ray / PFT / Audio / ECG reports (owner 08-12-2026). Access: same as the desks.
import { BulkReportUpload } from "@/components/reports/BulkReportUpload";

export default function BulkDiagnosticReportsPage() {
  return <BulkReportUpload mode="diag" />;
}
