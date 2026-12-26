// src/db/schema.ts
import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  jsonb,
  pgEnum,
  serial,
  date,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// 1. Roles & Status Enums
export const roleEnum = pgEnum("role", [
  "SUPER_ADMIN",
  "CLIENT_HR",
  "CAMP_COORDINATOR",
  "RECEPTIONIST",
  "NURSE",
  "FIELD_DOCTOR",
  "OFFICE_DOCTOR",
  "DOCTOR_EXAMINER",
  "PHLEBOTOMIST",
  "LAB_TECHNICIAN",
  "DIAGNOSTIC_TECHNICIAN",
  "MRD_OFFICER",
  // Phase 1 additions (additive enum values; existing values unchanged)
  "ADMIN",
  "CLIENT_COORDINATOR",
  "AUDITOR",
  // Specialist sign-off (27-11-2026): Pulmonologist / ENT / Cardiologist / Ophthalmologist / ...
  "SPECIALIST_DOCTOR",
  // Dynamic desks (0017): staff of a desk added from settings (e.g. "Dental Technician");
  // the shown role name and the single desk they may open come from the desk settings.
  "DESK_STAFF",
  // 0035 (owner 17-12-2026): printing press / vendor – Print Centre only, assigned clients only.
  "PRINT_VENDOR",
]);

export const fitnessStatusEnum = pgEnum("fitness_status", [
  "PENDING",
  "FIT",
  "FIT_WITH_CONDITION",
  "UNFIT",
  "TEMPORARILY_UNFIT_FOLLOW_UP",
]);

export const stationTypeEnum = pgEnum("station_type", [
  "REGISTRATION",
  "NURSING_STATION",
  "VITALS_ANTHROPOMETRY",
  "PHLEBOTOMY",
  "PATHOLOGY_LAB",
  "CHEST_XRAY",
  "ECG",
  "SPIROMETRY_PFT",
  "AUDIOMETRY",
  "VISION_SCREENING",
  "DOCTOR_EXAMINATION",
  "FIELD_DOCTOR_EXAM",
  "OFFICE_DOCTOR_REVIEW",
]);

/** The built-in desks. Desks added from settings use codes like "DESK_DENTAL" (0017: text columns). */
export type BuiltInStation = (typeof stationTypeEnum.enumValues)[number];
export type StationCode = BuiltInStation | `DESK_${string}`;

export const stationArrivalStatusEnum = pgEnum("station_arrival_status", [
  "PENDING",   // Checked in at reception, not yet at this desk
  "ARRIVED",   // Standing in queue at this desk
  "COMPLETED", // Test finished
  "SKIPPED",   // Intentionally bypassed
  "NA",        // Not contracted for this employee
]);

// 2. Clients & Agencies
export const clients = pgTable("clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  code: text("code").notNull().unique(),
  contactPerson: text("contact_person"),
  contactDesignation: text("contact_designation"),
  contactDepartment: text("contact_department"),
  email: text("email"),
  phone: text("phone"),
  address: text("address"),
  totalStrength: text("total_strength"),
  campMonth: text("camp_month"),
  // Phase 3C: hide fitness judgement + doctor remarks on what the CLIENT receives
  // (A4 summary, client Excel, PVC card). Doctors still always record them.
  hideJudgementOnReports: boolean("hide_judgement_on_reports").default(false).notNull(),
  // 0034 (owner 17-12-2026): final sign-off allowed although a test was not done at the camp (blank on the summary).
  signWithTestsNotDone: boolean("sign_with_tests_not_done").default(false).notNull(),
  // Client demands (26-11-2026): leave the client's name / the agency name off summary + health card,
  // and how long a fitness certificate is valid by default (an employee may have their own period).
  hideClientNameOnReports: boolean("hide_client_name_on_reports").default(false).notNull(),
  hideAgencyNameOnReports: boolean("hide_agency_name_on_reports").default(false).notNull(),
  defaultValidityMonths: integer("default_validity_months").default(12).notNull(),
  // Print the fitness word inside the round stamp (only for clients who want it).
  showFitnessInStamp: boolean("show_fitness_in_stamp").default(false).notNull(),
  // 0026: print the date of joining on summary / card (stored always, printed only when the client wants it).
  printDoj: boolean("print_doj").default(false).notNull(),
  // 0027: shift-wise monitoring – reception picks the duty shift at check-in; shift view per shift.
  shiftMonitoring: boolean("shift_monitoring").default(false).notNull(),
  // 0031: reception check-in slip settings (src/lib/checkin-slip.ts; empty = defaults).
  slipSettings: jsonb("slip_settings").$type<Record<string, unknown>>().default({}).notNull(),
  // 0031: client HR may edit employee details directly (otherwise HR sends a request).
  hrCanEditEmployees: boolean("hr_can_edit_employees").default(false).notNull(),
  // Specialist sign-off: which tests need it for this client and the default specialist per test
  // { [station]: specialistUserId }. A camp can override (camps.specialist_assignments).
  specialistDefaults: jsonb("specialist_defaults").$type<Record<string, string>>().default({}).notNull(),
  additionalContacts: jsonb("additional_contacts")
    .$type<Array<{ name: string; designation?: string; department?: string; email?: string; phone?: string }>>()
    .default([]),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // 0024 recycle bin: hidden everywhere while set; erased for good 30 days later.
  deletedAt: timestamp("deleted_at"),
  deletedByName: text("deleted_by_name"),
  deleteReason: text("delete_reason"),
  deleteMeta: jsonb("delete_meta").$type<{ campIds: string[]; userIds: string[]; wasActive: boolean }>(),
});

export const agencies = pgTable("agencies", {
  id: text("id").primaryKey(),
  clientId: text("client_id").references(() => clients.id).notNull(),
  name: text("name").notNull(),
  code: text("code").notNull(),
  contactPhone: text("contact_phone"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 3. Dynamic Services & Packages
// Last Updated: 20-11-2026 15:53 IST
// 3. Dynamic Services & Packages
export const services = pgTable("services", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  mainCategory: text("main_category").default("PATHOLOGY").notNull(),
  subCategory: text("sub_category").default("Blood Test").notNull(),
  station: text("station").$type<StationCode>().notNull(),
  schemaDefinition: jsonb("schema_definition").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
});

export const clientPackages = pgTable("client_packages", {
  id: text("id").primaryKey(),
  clientId: text("client_id").references(() => clients.id).notNull(),
  name: text("name").notNull(),
  activeServiceIds: jsonb("active_service_ids").$type<string[]>().notNull(),
  // 0026: tests done only for SELECTED employees (subset of activeServiceIds); the rest are for everyone.
  optionalServiceIds: jsonb("optional_service_ids").$type<string[]>().default([]).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 4. Camps
export const camps = pgTable("camps", {
  id: text("id").primaryKey(),
  clientId: text("client_id").references(() => clients.id).notNull(),
  packageId: text("package_id").references(() => clientPackages.id).notNull(),
  name: text("name").notNull(),
  location: text("location").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  status: text("status").default("ACTIVE").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Phase 2: frozen copy of the package + service definitions at camp creation,
  // so later package edits never change an existing camp.
  configSnapshot: jsonb("config_snapshot").$type<CampConfigSnapshot>(),
  snapshotAt: timestamp("snapshot_at"),
  // Specialist per test for this camp (overrides the client default): { [station]: specialistUserId }.
  specialistAssignments: jsonb("specialist_assignments").$type<Record<string, string>>().default({}).notNull(),
  // Coordinator sign-off "camp completed - data verified" (27-11-2026) with the checks at that moment.
  completedAt: timestamp("completed_at"),
  completedById: text("completed_by_id"),
  completedByName: text("completed_by_name"),
  completionNote: text("completion_note"),
  completionSnapshot: jsonb("completion_snapshot").$type<Record<string, number>>(),
  // 0022: while set, this camp runs on a camp server (zero-internet camp) and is view-only online.
  offlineLinkId: text("offline_link_id"),
  offlineSince: timestamp("offline_since"),
  // 0024 recycle bin (status = 'DELETED' while in the bin; the earlier status comes back on restore).
  deletedAt: timestamp("deleted_at"),
  deletedByName: text("deleted_by_name"),
  deleteReason: text("delete_reason"),
  deletedPrevStatus: text("deleted_prev_status"),
});

export interface CampConfigSnapshot {
  packageId: string;
  packageName: string;
  serviceIds: string[];
  services: Array<{
    id: string;
    code: string;
    name: string;
    mainCategory: string;
    subCategory: string;
    station: string;
    schemaDefinition: unknown;
    isActive: boolean;
  }>;
  snapshotAt: string;
  source: string;
  /** 0026: tests only for selected employees (missing in older snapshots = none). */
  optionalServiceIds?: string[];
  /** Owner 09-12-2026: thermal slip printing at this camp, set by the Camp Coordinator ("client" = client setting). */
  slipMode?: "client" | "on" | "off";
  /** Owner 09-12-2026: what the Camp Coordinator may do on camp day (also on the camp laptop), set by Super Admin. */
  campPowers?: {
    /** tests the coordinator may add to a person although the camp does not have them */
    extraTests?: string[];
    /** a test that may move to its own desk (e.g. PFR out of PFT) */
    splits?: { from: string; to: string }[];
    /** splits already done (the camp now uses `to` instead of `from`) */
    active?: { from: string; to: string; at: string; by: string }[];
  };
}

export const uhidSequence = pgTable("uhid_sequence", {
  year: integer("year").primaryKey(),
  currentVal: integer("current_val").default(0).notNull(),
  // 0022: camp server only – the last number of its reserved UHID block.
  maxVal: integer("max_val"),
});

// 0022: UHID numbers returned by finished camp servers; issued first (never wasted, never repeated).
export const uhidSpareRanges = pgTable("uhid_spare_ranges", {
  id: serial("id").primaryKey(),
  year: integer("year").notNull(),
  fromVal: integer("from_val").notNull(),
  toVal: integer("to_val").notNull(),
  sourceLinkId: text("source_link_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 0022: a camp being run on a camp server (zero-internet camp). Secret key stored as a hash only.
export const campOfflineLinks = pgTable("camp_offline_links", {
  id: text("id").primaryKey(),
  campId: text("camp_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  status: text("status").default("ACTIVE").notNull(),
  uhidYear: integer("uhid_year").notNull(),
  uhidFrom: integer("uhid_from").notNull(),
  uhidTo: integer("uhid_to").notNull(),
  createdById: text("created_by_id").notNull(),
  createdByName: text("created_by_name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  lastSyncAt: timestamp("last_sync_at"),
  lastSyncSummary: jsonb("last_sync_summary").$type<Record<string, unknown>>(),
  finishedAt: timestamp("finished_at"),
  finishedByName: text("finished_by_name"),
  returnedFrom: integer("returned_from"),
  returnedTo: integer("returned_to"),
});

// 0022: camp server only – which rows were already sent (hash), so only changes are sent again.
export const campSyncState = pgTable(
  "camp_sync_state",
  {
    tableName: text("table_name").notNull(),
    rowId: text("row_id").notNull(),
    hash: text("hash").notNull(),
    sentAt: timestamp("sent_at").defaultNow().notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tableName, t.rowId] }) })
);

// 5A. Persons — permanent Vyora-level identity (one per real human being).
// The same person can work for several clients over time; each camp attendance is a visit
// (the `employees` table). Client users never see other clients' visits.
export const persons = pgTable(
  "persons",
  {
    id: text("id").primaryKey(),
    uhid: text("uhid").unique(), // issued at first check-in; never changes afterwards
    fullName: text("full_name").notNull(),
    dob: date("dob"),
    gender: text("gender"),
    phone: text("phone"),
    email: text("email"),
    maritalStatus: text("marital_status"),
    bloodGroup: text("blood_group"),
    nameKey: text("name_key"), // normalised name for match suggestions
    phoneKey: text("phone_key"), // last 10 digits for match suggestions
    mergedIntoPersonId: text("merged_into_person_id"), // set when confirmed duplicate of another person
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    phoneKeyIdx: index("persons_phone_key_idx").on(table.phoneKey),
    nameKeyIdx: index("persons_name_key_idx").on(table.nameKey),
    dobIdx: index("persons_dob_idx").on(table.dob),
  })
);

// 5B. Client employment — a person's employee identity at one client.
// Owner rule: within a client, one Emp Code always means exactly one person.
export const clientEmployees = pgTable(
  "client_employees",
  {
    id: text("id").primaryKey(),
    personId: text("person_id").references(() => persons.id).notNull(),
    clientId: text("client_id").references(() => clients.id).notNull(),
    empCode: text("emp_code").notNull(),
    agencyId: text("agency_id").references(() => agencies.id),
    department: text("department"),
    designation: text("designation"),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    clientEmpCodeUnique: uniqueIndex("client_employees_client_emp_code_unique").on(table.clientId, table.empCode),
    personIdx: index("client_employees_person_idx").on(table.personId),
  })
);

// 5C. Employees = CAMP VISITS (one row per person per camp). Kept under its original
// name so all existing records, ids and references stay intact.
export const employees = pgTable(
  "employees",
  {
    id: text("id").primaryKey(),
    // Copy of the person's UHID for this visit ("PRE-…" until check-in). Not unique:
    // a returning person's visits share the same UHID.
    uhid: text("uhid").notNull(),
    personId: text("person_id").references(() => persons.id),
    clientEmployeeId: text("client_employee_id").references(() => clientEmployees.id),
    maritalStatus: text("marital_status"),
    // Exit desk (Phase 2)
    exitStatus: text("exit_status"), // null = still inside | EXITED | ESCAPED
    exitedAt: timestamp("exited_at"),
    exitedBy: text("exited_by"),
    exitReason: text("exit_reason"),
    missedStations: jsonb("missed_stations").$type<string[]>(),
    clientId: text("client_id").references(() => clients.id).notNull(),
    agencyId: text("agency_id").references(() => agencies.id),
    campId: text("camp_id").references(() => camps.id),
    empCode: text("emp_code").notNull(),
    fullName: text("full_name").notNull(),
    // Nullable since Phase 1: missing demographics are stored as NULL, never invented.
    gender: text("gender"),
    dob: date("dob"),
    age: integer("age"),
    department: text("department"),
    designation: text("designation"),
    hazardProfile: text("hazard_profile").default("ROUTINE"),
    assignedServiceIds: jsonb("assigned_service_ids").$type<string[]>(),
    // 0026: what the client planned for this person (from the import); null = package default.
    // Tests in assignedServiceIds but not here, added on camp day, are "extras" (see visit_test_changes).
    plannedServiceIds: jsonb("planned_service_ids").$type<string[]>(),
    dateOfJoining: date("date_of_joining"),
    // Blood group as given in the client's list; the lab result (bloodGroup) wins; a difference sets the flag.
    declaredBloodGroup: text("declared_blood_group"),
    bloodGroupMismatch: boolean("blood_group_mismatch").default(false).notNull(),
    // Plant / location, shift and any other column from the client's file.
    extraDetails: jsonb("extra_details").$type<Record<string, string>>(),
    // 0027: duty shift (1st / 2nd / 3rd / General …, list in Lists & Content) and employee type (Permanent / Contract …).
    dutyShift: text("duty_shift"),
    employeeType: text("employee_type"),
    // 0028: fields changed by online desks (Lab / Office Doctor) while the camp runs on a camp laptop { column: time };
    // the laptop's upload keeps these online values.
    onlineEdits: jsonb("online_edits").$type<Record<string, string>>(),
    phone: text("phone"),
    email: text("email"),
    bloodGroup: text("blood_group"),
    photoUrl: text("photo_url"),
    barcode: text("barcode"),
    pastHistory: text("past_history"),
    coMorbidities: text("co_morbidities"),

    // Phlebotomy Barcode & Container Tracking (1-Barcode-to-1-Employee Lock)
    labKitBarcode: text("lab_kit_barcode"),
    barcodeLocked: boolean("barcode_locked").default(false).notNull(),
    bloodCollected: boolean("blood_collected").default(false).notNull(),
    urineCollected: boolean("urine_collected").default(false).notNull(),
    // 0018: samples added in settings (Stool, Sputum, …): { key: ISO time collected }.
    extraSamples: jsonb("extra_samples").$type<Record<string, string>>().default({}).notNull(),
    specialContainerRequired: boolean("special_container_required").default(false).notNull(),
    specialContainerName: text("special_container_name"),
    specialContainerCollected: boolean("special_container_collected").default(false).notNull(),
    samplesCollectedAt: timestamp("samples_collected_at"),

    // Lab Handover Verification (Camp -> Rider -> Lab)
    handoverVerified: boolean("handover_verified").default(false).notNull(),
    handoverVerifiedAt: timestamp("handover_verified_at"),
    handoverRiderName: text("handover_rider_name"),
    handoverPhleboName: text("handover_phlebo_name"),
    handoverBatchNumber: integer("handover_batch_number").default(0),

    // Reception Vitals (Locked to Reception)
    heightCm: text("height_cm"),
    weightKg: text("weight_kg"),
    bmi: text("bmi"),

    // Nurse Vitals
    nurseBpSystolic: text("nurse_bp_systolic"),
    nurseBpDiastolic: text("nurse_bp_diastolic"),
    nursePulseBpm: text("nurse_pulse_bpm"),
    nurseSpo2: text("nurse_spo2"),
    nurseVisionDistanceRight: text("nurse_vision_dist_right"),
    nurseVisionDistanceLeft: text("nurse_vision_dist_left"),
    nurseVisionNearRight: text("nurse_vision_near_right"),
    nurseVisionNearLeft: text("nurse_vision_near_left"),
    nurseColorVision: text("nurse_color_vision"),
    // Phase 3C: vision fields saved while still the pre-filled template text.
    visionTemplateFields: jsonb("vision_template_fields").$type<string[]>().default([]).notNull(),
    // Certificate validity for THIS employee when it differs from the client default (e.g. 6 months).
    validityMonths: integer("validity_months"),
    nurseRecordedAt: timestamp("nurse_recorded_at"),

    // Field Doctor Re-write Overrides (BP, Pulse, SpO2 only)
    doctorBpSystolic: text("doctor_bp_systolic"),
    doctorBpDiastolic: text("doctor_bp_diastolic"),
    doctorPulseBpm: text("doctor_pulse_bpm"),
    doctorSpo2: text("doctor_spo2"),
    doctorVitalsRewritten: boolean("doctor_vitals_rewritten").default(false).notNull(),

    // Camp Gate Check-In Status
    checkInStatus: text("check_in_status").default("PRE_REGISTERED").notNull(),
    checkedInAt: timestamp("checked_in_at"),
    // 0020: who checked the person in; last edit of their details after check-in.
    checkedInById: text("checked_in_by_id"),
    checkedInByName: text("checked_in_by_name"),
    detailsEditedAt: timestamp("details_edited_at"),
    detailsEditedByName: text("details_edited_by_name"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    // Phase 2: a visit is unique per camp (the per-client rule lives in client_employees).
    campEmpUnique: uniqueIndex("employees_camp_emp_code_unique").on(table.campId, table.empCode),
    personCampUnique: uniqueIndex("employees_person_camp_unique")
      .on(table.personId, table.campId)
      .where(sql`${table.personId} IS NOT NULL`),
    personIdx: index("employees_person_idx").on(table.personId),
    uhidIdx: index("uhid_idx").on(table.uhid),
    campCheckInIdx: index("camp_checkin_idx").on(table.campId, table.checkInStatus),
    labKitIdx: index("lab_kit_idx").on(table.labKitBarcode),
    // Phase 1: DB-enforced barcode uniqueness (prevents concurrent double-assignment).
    labKitUnique: uniqueIndex("employees_lab_kit_barcode_unique")
      .on(table.labKitBarcode)
      .where(sql`${table.labKitBarcode} IS NOT NULL`),
  })
);

// 6. Station Checklist: With "Mark as Arrived" State & Post-Save Edit Lock
export const stationChecklist = pgTable(
  "station_checklist",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    station: text("station").$type<StationCode>().notNull(),
    status: text("status").default("PENDING").notNull(),
    arrivalStatus: stationArrivalStatusEnum("arrival_status").default("PENDING").notNull(),
    isLocked: boolean("is_locked").default(false).notNull(),
    arrivedAt: timestamp("arrived_at"),
    completedAt: timestamp("completed_at"),
    completedBy: text("completed_by"),
  },
  (table) => ({
    campStationIdx: index("camp_station_idx").on(table.campId, table.station),
    empStationIdx: index("emp_station_idx").on(table.employeeId, table.station),
    // Phase 2: one checklist row per visit per station.
    visitStationUnique: uniqueIndex("station_checklist_visit_station_unique").on(
      table.employeeId,
      table.campId,
      table.station
    ),
  })
);

// 6B. Archive of duplicate checklist rows removed by migration 0002 (kept, never deleted).
export const stationChecklistArchive = pgTable("station_checklist_archive", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull(),
  campId: text("camp_id").notNull(),
  station: text("station").notNull(),
  status: text("status"),
  arrivalStatus: text("arrival_status"),
  isLocked: boolean("is_locked"),
  arrivedAt: timestamp("arrived_at"),
  completedAt: timestamp("completed_at"),
  completedBy: text("completed_by"),
  archivedAt: timestamp("archived_at").defaultNow().notNull(),
  archiveReason: text("archive_reason").notNull(),
});

// 7. Diagnostic Records (Media captures, file uploads, reports)
export const diagnosticRecords = pgTable("diagnostic_records", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").references(() => employees.id).notNull(),
  campId: text("camp_id").references(() => camps.id).notNull(),
  serviceId: text("service_id"),
  serviceCode: text("service_code").default("SRV_GENERAL").notNull(),
  station: text("station").$type<StationCode>().notNull(),
  structuredData: jsonb("structured_data").notNull(),
  findingsSummary: text("findings_summary"),
  isAbnormal: boolean("is_abnormal").default(false).notNull(),
  identityMismatch: boolean("identity_mismatch").default(false).notNull(),
  identityMismatchNote: text("identity_mismatch_note"),
  attachmentUrls: jsonb("attachment_urls").$type<string[]>().default([]).notNull(),
  capturedAfterCamp: boolean("captured_after_camp").default(false).notNull(),
  extractedViaOcr: boolean("extracted_via_ocr").default(false).notNull(),
  // Phase 3: "COMPLETE" or "REPORT_PENDING" (test done at the desk, report file attached later).
  reportStatus: text("report_status").default("COMPLETE").notNull(),
  // Phase 3B (lab): tests added at the lab desk that are NOT in the package (marked "Extra"),
  // and the parameter keys found abnormal by the reference ranges (for reports / urine summary).
  extraServiceIds: jsonb("extra_service_ids").$type<string[]>().default([]).notNull(),
  abnormalKeys: jsonb("abnormal_keys").$type<string[]>().default([]).notNull(),
  // Phase 3C: "findingsSummary" when it was saved still as the pre-filled template text.
  templateFields: jsonb("template_fields").$type<string[]>().default([]).notNull(),
  // 0039 (owner 26-12-2026): lab report saved as INTERIM (some results still pending) – the final report replaces it.
  isInterim: boolean("is_interim").default(false).notNull(),
  enteredBy: text("entered_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 7B. Files (Phase 3): every uploaded clinical document / image, stored in the file storage
// (local disk now, cloud later) — never inside the database. Replaced files are kept.
export const files = pgTable(
  "files",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(), // DIAGNOSTIC_REPORT | LAB_REPORT | PHOTO | SIGNATURE | STAMP | STAFF_DOCUMENT
    storageKey: text("storage_key").notNull(),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    clientId: text("client_id").references(() => clients.id),
    campId: text("camp_id").references(() => camps.id),
    employeeId: text("employee_id").references(() => employees.id),
    station: text("station"),
    entityType: text("entity_type"), // e.g. DIAGNOSTIC_RECORD once linked
    entityId: text("entity_id"),
    status: text("status").default("ACTIVE").notNull(), // ACTIVE | REPLACED
    replacedByFileId: text("replaced_by_file_id"),
    replaceReason: text("replace_reason"),
    replacedAt: timestamp("replaced_at"),
    replacedBy: text("replaced_by"),
    // Lab report text extraction / OCR (Phase 3B)
    processingStatus: text("processing_status").default("NONE").notNull(),
    extractedText: text("extracted_text"),
    extractedData: jsonb("extracted_data"),
    processedAt: timestamp("processed_at"),
    uploadedBy: text("uploaded_by").notNull(),
    uploadedByName: text("uploaded_by_name").notNull(),
    uploadedAt: timestamp("uploaded_at").defaultNow().notNull(),
  },
  (table) => ({
    entityIdx: index("files_entity_idx").on(table.entityType, table.entityId),
    employeeIdx: index("files_employee_idx").on(table.employeeId),
    processingIdx: index("files_processing_idx").on(table.campId, table.processingStatus),
  })
);

// 8. On-Field Doctor Physical Examination ONLY
export const fieldDoctorExams = pgTable("field_doctor_exams", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").references(() => employees.id).notNull().unique(),
  campId: text("camp_id").references(() => camps.id).notNull(),
  doctorId: text("doctor_id").notNull(),
  doctorName: text("doctor_name").notNull(),
  // Phase 1: no default "Normal" findings. Every finding must be entered explicitly by the doctor.
  entFinding: text("ent_finding").notNull(),
  oralFinding: text("oral_finding").notNull(),
  headNeckFinding: text("head_neck_finding").notNull(),
  cvsFinding: text("cvs_finding").notNull(),
  rsFinding: text("rs_finding").notNull(),
  abdomenFinding: text("abdomen_finding").notNull(),
  cnsFinding: text("cns_finding").notNull(),
  musculoskeletal: text("musculoskeletal").notNull(),
  skinInspection: text("skin_inspection").notNull(),
  herniaHydrocele: text("hernia_hydrocele").notNull(),
  clinicalRemarks: text("clinical_remarks"),
  // Phase 3 (owner decision 25-11-2026): structured history recorded by the field doctor.
  pastHistory: jsonb("past_history").$type<Array<{ item: string; note?: string }>>(),
  presentComplaints: text("present_complaints"),
  comorbidities: jsonb("comorbidities").$type<
    Array<{ name: string; medicine: string; durationValue: number; durationUnit: "months" | "years" }>
  >(),
  hasComorbidities: boolean("has_comorbidities"),
  // Phase 3C: findings saved while still the pre-filled template text.
  templateFields: jsonb("template_fields").$type<string[]>().default([]).notNull(),
  examinedAt: timestamp("examined_at").defaultNow().notNull(),
});

// 9. Doctor Reviews (Office Doctor & Final Legal Fitness Sign-Off)
export const doctorReviews = pgTable("doctor_reviews", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").references(() => employees.id).notNull().unique(),
  campId: text("camp_id").references(() => camps.id).notNull(),
  doctorId: text("doctor_id").notNull(),
  doctorName: text("doctor_name").notNull(),
  doctorRegNo: text("doctor_reg_no").notNull(),

  // Panel-Specific Clinical Remarks (Office Doctor)
  vitalsRemark: text("vitals_remark"),
  labRemark: text("lab_remark"),
  xrayRemark: text("xray_remark"),
  pftRemark: text("pft_remark"),
  audioRemark: text("audio_remark"),
  fieldDoctorExamRemark: text("field_doctor_exam_remark"),
  // Phase 3C: remarks signed while still the pre-filled template text.
  templateFields: jsonb("template_fields").$type<string[]>().default([]).notNull(),
  // Fixed at sign-off so a printed summary / card never changes later:
  // examination date (day examined at the camp) + validity months -> valid till.
  examinationDate: date("examination_date"),
  validityMonths: integer("validity_months"),
  validTill: date("valid_till"),
  // Summary serial no "YYYY/MM/DD/CLIENTCODE/NNN" (exam date / client / running number), fixed at sign-off.
  serialNo: text("serial_no").unique(),

  // Final Regulatory Determination
  fitnessStatus: fitnessStatusEnum("fitness_status").notNull(),
  followUpDate: date("follow_up_date"),
  clinicalNotes: text("clinical_notes"),
  systemicExamination: jsonb("systemic_examination"),
  recommendations: text("recommendations"),
  doctorSignatureUrl: text("doctor_signature_url"),
  // The doctor's saved signature file used for this sign-off (replaces drawing every time).
  signatureFileId: text("signature_file_id"),
  isSigned: boolean("is_signed").default(false).notNull(),
  signedAt: timestamp("signed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 10. MRD Dossiers & Archival
export const mrdDossiers = pgTable("mrd_dossiers", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").references(() => employees.id).notNull().unique(),
  campId: text("camp_id").references(() => camps.id).notNull(),
  clientId: text("client_id").references(() => clients.id).notNull(),
  agencyId: text("agency_id").references(() => agencies.id),
  consolidatedPdfUrl: text("consolidated_pdf_url"),
  idCardPdfUrl: text("id_card_pdf_url"),
  physicalFileLocation: text("physical_file_location"),
  archivedStatus: text("archived_status").default("DIGITAL_READY").notNull(),
  lastAuditedAt: timestamp("last_audited_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 11. Phlebotomy Bulk Handovers (Camp -> Rider -> Lab)
export const phlebotomyHandovers = pgTable(
  "phlebotomy_handovers",
  {
  id: text("id").primaryKey(),
  campId: text("camp_id").references(() => camps.id).notNull(),
  batchNumber: integer("batch_number").default(1).notNull(),
  phleboName: text("phlebo_name").notNull(),
  riderName: text("rider_name").notNull(),
  phleboAcknowledged: boolean("phlebo_acknowledged").default(false).notNull(),
  riderAcknowledged: boolean("rider_acknowledged").default(false).notNull(),
  handoverType: text("handover_type").default("CAMP_TO_RIDER").notNull(),
  totalVerifiedCount: integer("total_verified_count").default(0).notNull(),
  verifiedEmployeeIds: jsonb("verified_employee_ids").$type<string[]>().default([]).notNull(),
  notes: text("notes"),
  handedOverAt: timestamp("handed_over_at").defaultNow().notNull(),
  },
  (table) => ({
    // Phase 2: two desks can never create the same batch number for a camp.
    campBatchUnique: uniqueIndex("phlebotomy_handovers_camp_batch_unique").on(table.campId, table.batchNumber),
  })
);

// 12. Camp Coordinator Correction & Unlock Requests
export const correctionRequests = pgTable("correction_requests", {
  id: text("id").primaryKey(),
  campId: text("camp_id").references(() => camps.id).notNull(),
  employeeId: text("employee_id").references(() => employees.id).notNull(),
  station: text("station").$type<StationCode>().notNull(),
  requestedBy: text("requested_by").notNull(),
  requestedByRole: text("requested_by_role").notNull(),
  reason: text("reason").notNull(),
  status: text("status").default("PENDING").notNull(),
  resolvedBy: text("resolved_by"),
  resolutionNote: text("resolution_note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at"),
});

// 13. System Users (RBAC + Per-Station Diagnostic Technician Scoping)
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").default("RECEPTIONIST").notNull(),
  assignedClientId: text("assigned_client_id").references(() => clients.id),
  // 0035: clients a PRINT_VENDOR may print for.
  printClientIds: jsonb("print_client_ids").$type<string[]>().default([]).notNull(),
  assignedStation: text("assigned_station").$type<StationCode>(),
  // 0020: more desks this technician may work (besides assignedStation).
  extraStations: jsonb("extra_stations").$type<string[]>().default([]).notNull(),
  // 0027: given by the Super Admin on top of the role ("converter", "shift_view").
  extraPermissions: jsonb("extra_permissions").$type<string[]>().default([]).notNull(),
  // 0028: sign-in allowed until this time although the person has no running camp (Coordinator "allow again").
  accessUntil: timestamp("access_until"),
  // 0029: two-step login (code from an authenticator app). Secret stored encrypted; enabled when mfaEnabledAt is set.
  mfaSecret: text("mfa_secret"),
  mfaEnabledAt: timestamp("mfa_enabled_at"),
  mfaLastStep: integer("mfa_last_step"),
  failedAttempts: integer("failed_attempts").default(0).notNull(),
  lockedUntil: timestamp("locked_until"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Phase 1: incrementing this revokes every existing session for the user.
  tokenVersion: integer("token_version").default(0).notNull(),
  lastLoginAt: timestamp("last_login_at"),
  // Phase 1: individual clinician identity used for sign-off (never shared / hardcoded).
  qualification: text("qualification"),
  registrationNumber: text("registration_number"),
  registrationCouncil: text("registration_council"),
  // Saved signature (26-11-2026): drawn/uploaded once by the doctor, reused at every sign-off.
  // This is the APPROVED (active) one.
  signatureFileId: text("signature_file_id"),
  // A new / changed signature waits here until a Super Admin approves it (27-11-2026).
  pendingSignatureFileId: text("pending_signature_file_id"),
  // Specialist doctors: their specialty (e.g. Pulmonologist). List is editable by Super Admin.
  specialty: text("specialty"),
});

// 13A. Login attempt log (IP + email throttling)
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    ipAddress: text("ip_address"),
    success: boolean("success").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    emailIdx: index("login_attempts_email_idx").on(table.email, table.createdAt),
    ipIdx: index("login_attempts_ip_idx").on(table.ipAddress, table.createdAt),
  })
);

// 13B. Staff Onboarding Documentation (KYC / Certificates)
export const staffDocuments = pgTable("staff_documents", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id).notNull(),
  docType: text("doc_type").notNull(),
  fileName: text("file_name").notNull(),
  fileUrl: text("file_url").notNull(),
  uploadedAt: timestamp("uploaded_at").defaultNow().notNull(),
});

// 13C. Staff Camp Attendance & Station Check-In/Out
export const staffAttendance = pgTable("staff_attendance", {
  id: text("id").primaryKey(),
  campId: text("camp_id").references(() => camps.id).notNull(),
  userId: text("user_id").references(() => users.id).notNull(),
  userName: text("user_name").notNull(),
  userRole: text("user_role").notNull(),
  station: text("station").notNull(),
  checkInTime: timestamp("check_in_time").defaultNow().notNull(),
  checkOutTime: timestamp("check_out_time"),
  approvalStatus: text("approval_status").default("PENDING").notNull(),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at"),
  notes: text("notes"),
});

// // Last Updated: 20-11-2026 15:53 IST
// 14. Lab Parameter Alias Dictionary (Dynamic Multi-Lab OCR Mapping + Normal Ranges)
export const labParameterAliases = pgTable("lab_parameter_aliases", {
  id: text("id").primaryKey(),
  canonicalKey: text("canonical_key").notNull().unique(),
  displayLabel: text("display_label").notNull(),
  unit: text("unit"),
  normalMin: text("normal_min"),
  normalMax: text("normal_max"),
  normalText: text("normal_text"),
  aliases: jsonb("aliases").$type<string[]>().default([]).notNull(),
  // Phase 3B: female range (when different), grouping, order, and the doctor's check of the range.
  normalMinFemale: text("normal_min_female"),
  normalMaxFemale: text("normal_max_female"),
  paramGroup: text("param_group"),
  sortOrder: integer("sort_order"),
  reviewedByName: text("reviewed_by_name"),
  reviewedAt: timestamp("reviewed_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 15. System Settings & Audit Logs
export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  userRole: text("user_role").notNull(),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  previousState: jsonb("previous_state"),
  newState: jsonb("new_state"),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  timestamp: timestamp("timestamp").defaultNow().notNull(),
  },
  (table) => ({
    tsIdx: index("audit_logs_timestamp_idx").on(table.timestamp),
    entityIdx: index("audit_logs_entity_idx").on(table.entityType, table.entityId),
  })
);
// Specialist sign-off (27-11-2026): a specialist signs a test's report; the signature block is
// stamped onto a copy of the report file (signed_file_id). One sign-off per visit and test.
export const specialistSignoffs = pgTable(
  "specialist_signoffs",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    station: text("station").notNull(),
    specialistId: text("specialist_id").notNull(),
    specialistName: text("specialist_name").notNull(),
    specialty: text("specialty").notNull(),
    sourceFileId: text("source_file_id"),
    signedFileId: text("signed_file_id"),
    remark: text("remark"),
    signedAt: timestamp("signed_at").defaultNow().notNull(),
  },
  (t) => ({ uniq: uniqueIndex("specialist_signoffs_visit_station").on(t.employeeId, t.campId, t.station) })
);

// 0019: secure report download links for clients (token kept only as a SHA-256 hash).
export const reportLinks = pgTable(
  "report_links",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    createdById: text("created_by_id").notNull(),
    createdByName: text("created_by_name").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    downloadCount: integer("download_count").default(0).notNull(),
    lastDownloadAt: timestamp("last_download_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({ campIdx: index("report_links_camp_idx").on(t.campId) })
);

// 0019: every report email prepared / sent / failed.
export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: text("id").primaryKey(),
    campId: text("camp_id").references(() => camps.id),
    kind: text("kind").notNull(), // FULL | UPDATE
    recipients: jsonb("recipients").$type<string[]>().notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    attachments: jsonb("attachments").$type<{ name: string; bytes: number }[]>().default([]).notNull(),
    linkId: text("link_id"),
    status: text("status").notNull(), // SENT | FAILED | NOT_CONFIGURED
    error: text("error"),
    provider: text("provider"),
    sentById: text("sent_by_id").notNull(),
    sentByName: text("sent_by_name").notNull(),
    signedCount: integer("signed_count"),
    totalCount: integer("total_count"),
    employeeIds: jsonb("employee_ids").$type<string[]>().default([]).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    sentAt: timestamp("sent_at"),
  },
  (t) => ({ campIdx: index("email_outbox_camp_idx").on(t.campId) })
);

// 0024: messages from a client's HR to Vyora ("Contact us" on the HR dashboard).
export const hrMessages = pgTable(
  "hr_messages",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").references(() => clients.id).notNull(),
    campId: text("camp_id"),
    fromUserId: text("from_user_id").notNull(),
    fromName: text("from_name").notNull(),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    status: text("status").default("OPEN").notNull(), // OPEN | ANSWERED | CLOSED
    reply: text("reply"),
    repliedByName: text("replied_by_name"),
    repliedAt: timestamp("replied_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({
    clientIdx: index("hr_messages_client_idx").on(t.clientId, t.createdAt),
    statusIdx: index("hr_messages_status_idx").on(t.status),
  })
);

// 0026: every add / remove of a test for one visit (who, why, where from). Extras = added on camp day.
export const visitTestChanges = pgTable(
  "visit_test_changes",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    serviceId: text("service_id").notNull(),
    action: text("action").notNull(), // ADD | REMOVE
    source: text("source").notNull(), // IMPORT | RECEPTION | COORDINATOR | DOCTOR | SUPER_ADMIN | HR_REQUEST
    isExtra: boolean("is_extra").default(false).notNull(),
    reason: text("reason"),
    byUserId: text("by_user_id"),
    byName: text("by_name"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({
    empIdx: index("visit_test_changes_emp_idx").on(t.employeeId),
    campIdx: index("visit_test_changes_camp_idx").on(t.campId, t.isExtra),
  })
);

// 0026: client HR asks to add / remove a test for an employee; Coordinator / Super Admin decides.
// 0028: camp-day staff assigned to a camp; "End duty" closes the assignment until allowed again.
export const campStaff = pgTable("camp_staff", {
  id: text("id").primaryKey(),
  campId: text("camp_id").notNull().references(() => camps.id),
  userId: text("user_id").notNull().references(() => users.id),
  assignedByName: text("assigned_by_name"),
  assignedAt: timestamp("assigned_at").defaultNow().notNull(),
  dutyEndedAt: timestamp("duty_ended_at"),
  dutyEndedByName: text("duty_ended_by_name"),
});

// 0027: unfinished Excel conversions (deleted 30 days after import).
export const converterProjects = pgTable("converter_projects", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().references(() => clients.id),
  campId: text("camp_id").references(() => camps.id),
  name: text("name").notNull(),
  status: text("status").default("DRAFT").notNull(),
  state: jsonb("state").$type<Record<string, unknown>>().default({}).notNull(),
  createdBy: text("created_by"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  importedAt: timestamp("imported_at"),
  deleteAfter: timestamp("delete_after"),
});

export const testChangeRequests = pgTable(
  "test_change_requests",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").references(() => clients.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    serviceId: text("service_id").notNull(),
    action: text("action").notNull(), // ADD | REMOVE
    note: text("note"),
    status: text("status").default("OPEN").notNull(), // OPEN | APPROVED | REJECTED
    requestedById: text("requested_by_id").notNull(),
    requestedByName: text("requested_by_name").notNull(),
    decidedByName: text("decided_by_name"),
    decisionNote: text("decision_note"),
    decidedAt: timestamp("decided_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({ statusIdx: index("test_change_requests_status_idx").on(t.status, t.clientId) })
);

// 0031: client HR asks to change employee details (when the client has no direct HR editing).
export const employeeDetailRequests = pgTable(
  "employee_detail_requests",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").references(() => clients.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    /** { field: { from, to } } */
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull(),
    note: text("note"),
    status: text("status").default("OPEN").notNull(), // OPEN | APPROVED | REJECTED
    requestedById: text("requested_by_id").notNull(),
    requestedByName: text("requested_by_name").notNull(),
    decidedByName: text("decided_by_name"),
    decisionNote: text("decision_note"),
    decidedAt: timestamp("decided_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({ statusIdx: index("employee_detail_requests_status_idx").on(t.status, t.clientId) })
);

// 0033 (owner 16-12-2026): print centre – each print / download of a report set or single part.
export const reportPrints = pgTable(
  "report_prints",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    parts: jsonb("parts").$type<string[]>().default([]).notNull(),
    printedById: text("printed_by_id").notNull(),
    printedByName: text("printed_by_name").notNull(),
    printedAt: timestamp("printed_at").defaultNow().notNull(),
    // 0040 (owner 26-12-2026): ORIGINAL_SUMMARY | ORIGINAL_PAGES | DUPLICATE (NULL = before 0040, counted as duplicate)
    copyType: text("copy_type"),
  },
  (t) => [index("report_prints_camp_idx").on(t.campId, t.employeeId)],
);

// 0038 (owner 18-12-2026): lab sample collected but a test could not be run – "Not processed" per test with a reason.
export const labNotProcessed = pgTable(
  "lab_not_processed",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    testKey: text("test_key").notNull(), // lab service id, or BLOOD_GROUP
    testName: text("test_name").notNull(),
    reason: text("reason").notNull(),
    note: text("note"),
    byId: text("by_id").notNull(),
    byName: text("by_name").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("lab_not_processed_emp_test_uq").on(t.employeeId, t.testKey), index("lab_not_processed_camp_idx").on(t.campId, t.employeeId)],
);

// 0037 (owner 18-12-2026): Print Centre downloaded (for the vendor) / failed history → "Downloaded" and "Failed" tabs.
export const reportPrintAttempts = pgTable(
  "report_print_attempts",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    status: text("status").notNull(), // DOWNLOADED | FAILED
    parts: jsonb("parts").$type<string[]>().default([]).notNull(),
    format: text("format"),
    reason: text("reason"),
    copyType: text("copy_type"), // 0040 – see reportPrints
    byId: text("by_id").notNull(),
    byName: text("by_name").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("report_print_attempts_camp_idx").on(t.campId, t.employeeId, t.createdAt)],
);

// 0036 (owner 17-12-2026): hard-copy lab report handover – delivery batches and scanned receipts.
export const labReportBatches = pgTable(
  "lab_report_batches",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").references(() => clients.id).notNull(),
    name: text("name").notNull(),
    status: text("status").default("OPEN").notNull(),
    note: text("note"),
    createdById: text("created_by_id").notNull(),
    createdByName: text("created_by_name").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    closedAt: timestamp("closed_at"),
  },
  (t) => [index("lab_report_batches_client_idx").on(t.clientId, t.createdAt)],
);
export const labReportReceipts = pgTable(
  "lab_report_receipts",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id").references(() => labReportBatches.id).notNull(),
    clientId: text("client_id").references(() => clients.id).notNull(),
    campId: text("camp_id").references(() => camps.id).notNull(),
    employeeId: text("employee_id").references(() => employees.id).notNull(),
    kitBarcode: text("kit_barcode").notNull(),
    scannedById: text("scanned_by_id").notNull(),
    scannedByName: text("scanned_by_name").notNull(),
    scannedAt: timestamp("scanned_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("lab_report_receipts_employee_uq").on(t.employeeId),
    index("lab_report_receipts_batch_idx").on(t.batchId),
    index("lab_report_receipts_client_idx").on(t.clientId, t.campId),
  ],
);
