/** Tipos de la API. Importes, cantidades y porcentajes viajan como cadenas decimales. */

export type Dec = string;
export type Unit = "m2" | "m3" | "kg" | "ml" | "ud" | "h";
export type ResourceType = "material" | "labor" | "machinery" | "consumable" | "transport" | "subcontract";
export type Responsible = "livanza" | "client" | "subcontractor" | "pending" | "not_included";
export type Difficulty = "baja" | "media" | "alta" | "muy_alta";
export type QuoteStatus =
  | "draft" | "preparing" | "sent" | "pending" | "negotiation" | "accepted" | "rejected" | "expired";
export type QuoteMode = "quick_m2" | "custom" | "detailed" | "combined";
export type OfferFormat = "global" | "detailed";
export type VersionStatus = "draft" | "issued" | "superseded" | "accepted";
export type TaxMode = "iva_general" | "iva_reducido" | "inversion_sujeto_pasivo" | "exento" | "custom";
export type TariffScope = "general" | "province" | "client" | "project";
export type FactorType = "volume" | "floors" | "difficulty" | "location";
export type ProjectStatus = "prospect" | "quoting" | "won" | "in_progress" | "finished" | "lost";
export type ActivityType = "call" | "email" | "meeting" | "visit" | "note" | "task";
export type CostCategory = ResourceType | "indirect";

export type Permission =
  | "clients.read" | "clients.write" | "projects.read" | "projects.write"
  | "catalog.read" | "catalog.write" | "resources.read" | "resources.write"
  | "tariffs.read" | "tariffs.write" | "quotes.read" | "quotes.write" | "quotes.issue" | "quotes.approve"
  | "costs.view" | "crm.read" | "crm.write" | "actual_costs.read" | "actual_costs.write"
  | "reports.view" | "imports.run" | "settings.manage" | "users.manage" | "audit.view";

export interface SessionUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  permissions: Permission[];
  company_id: string;
  company_name: string;
}

export interface Meta {
  units: Record<Unit, string>;
  resource_types: Record<ResourceType, string>;
  responsibles: Record<Responsible, string>;
  quote_statuses: Record<QuoteStatus, string>;
  quote_transitions: Record<QuoteStatus, QuoteStatus[]>;
  tax_modes: Record<TaxMode, string>;
  tax_default_rates: Partial<Record<TaxMode, Dec>>;
  difficulties: Record<Difficulty, string>;
  quote_modes: Record<QuoteMode, string>;
  permissions: Record<Permission, string>;
}

/* ------------------------------------------------------------------ Maestros */

export interface Client {
  id: string;
  name: string;
  legal_name: string | null;
  tax_id: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  payment_terms: string | null;
  notes: string | null;
  is_active: boolean;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface Contact {
  id: string;
  name: string;
  position: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
}

export interface ClientDetail extends Client {
  contacts: Contact[];
  quotes_count: number;
  projects_count: number;
  offered_amount: Dec;
  won_amount: Dec;
}

export interface HistoryEntry {
  kind: string;
  id: string;
  date: string;
  title: string;
  status: string | null;
  amount: Dec | null;
}

export interface Project {
  id: string;
  client_id: string;
  client_name: string | null;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  province: string | null;
  surface_m2: Dec | null;
  floors_above: number | null;
  floors_below: number | null;
  typology: string | null;
  difficulty: Difficulty | null;
  status: ProjectStatus;
  start_date: string | null;
  end_date: string | null;
  notes: string | null;
  awarded_version_id: string | null;
  contract_amount: Dec | null;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface Resource {
  id: string;
  code: string;
  name: string;
  type: ResourceType;
  unit: Unit;
  unit_cost: Dec;
  supplier: string | null;
  notes: string | null;
  pending_validation: boolean;
  is_active: boolean;
  cost_updated_on: string | null;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface CatalogItem {
  id: string;
  code: string;
  category: string;
  name: string;
  description: string | null;
  unit: Unit;
  covers_codes: string[];
  is_subcontract: boolean;
  is_active: boolean;
  is_demo: boolean;
  resources_count: number;
  /** Solo con permiso de costes. */
  unit_cost?: Dec | null;
  created_at: string;
  updated_at: string;
}

export interface DecompositionLine {
  resource_id: string;
  code: string;
  name: string;
  type: ResourceType;
  unit: Unit;
  quantity_per_unit: Dec;
  unit_cost?: Dec | null;
  amount?: Dec | null;
}

export interface CatalogDetail extends CatalogItem {
  resources: DecompositionLine[];
}

export interface Tariff {
  id: string;
  catalog_item_id: string;
  catalog_code: string | null;
  catalog_name: string | null;
  unit: Unit | null;
  name: string;
  scope: TariffScope;
  province: string | null;
  client_id: string | null;
  client_name: string | null;
  project_id: string | null;
  project_name: string | null;
  base_price: Dec;
  /** Solo con permiso de costes. */
  estimated_cost?: Dec | null;
  valid_from: string;
  valid_to: string | null;
  validity: "vigente" | "caducada" | "futura";
  superseded_by_id: string | null;
  pending_validation: boolean;
  notes: string | null;
  is_demo: boolean;
  created_at: string;
}

export interface TariffRule {
  id: string;
  tariff_id: string | null;
  factor_type: FactorType;
  label: string;
  min_value: Dec | null;
  max_value: Dec | null;
  match_value: string | null;
  factor: Dec;
  pending_validation: boolean;
  is_active: boolean;
  is_demo: boolean;
}

export interface TariffResolution {
  status: "ok" | "expired" | "missing";
  tariff: Tariff | null;
  warnings: string[];
  factor_volume: Dec;
  factor_floors: Dec;
  factor_difficulty: Dec;
  factor_location: Dec;
  adjusted_unit_price: Dec | null;
}

/* ------------------------------------------------------------------ Presupuestos */

export interface QuoteRow {
  id: string;
  number: string;
  title: string;
  status: QuoteStatus;
  client_id: string;
  client_name: string;
  project_id: string | null;
  project_name: string | null;
  owner_id: string;
  owner_name: string | null;
  current_version_id: string | null;
  accepted_version_id: string | null;
  expected_close: string | null;
  lost_reason: string | null;
  sent_at: string | null;
  decided_at: string | null;
  version_number: number | null;
  version_status: VersionStatus | null;
  taxable_base: Dec | null;
  total: Dec | null;
  /** Solo con permiso de costes. */
  margin_pct?: Dec | null;
  valid_until: string | null;
  overdue: boolean;
  probability: number | null;
  next_action: string | null;
  next_action_at: string | null;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface QuoteDocument {
  id: string;
  kind: string;
  filename: string;
  sha256: string;
  size_bytes: number;
  created_at: string;
}

export interface VersionRow {
  id: string;
  version_number: number;
  status: VersionStatus;
  offer_format: OfferFormat;
  issued_at: string | null;
  issued_by_name: string | null;
  valid_until: string | null;
  snapshot_hash: string | null;
  integrity_ok: boolean | null;
  taxable_base: Dec | null;
  total: Dec | null;
  margin_pct?: Dec | null;
  created_at: string;
  documents: QuoteDocument[];
}

export interface StatusEntry {
  from_status: QuoteStatus | null;
  to_status: QuoteStatus;
  note: string | null;
  version_id: string | null;
  changed_by_name: string | null;
  changed_at: string;
}

export interface QuoteDetail {
  quote: QuoteRow;
  versions: VersionRow[];
  status_history: StatusEntry[];
  allowed_transitions: QuoteStatus[];
}

export interface QuoteTemplate {
  id: string;
  name: string;
  description: string | null;
  chapters: number;
  items: number;
  created_at: string;
}

/** Claves de asignación: «*», «type:<tipo de recurso>» o «resource:<clave del recurso>». */
export type Assignments = Record<string, Responsible>;

export interface StateResource {
  id: string;
  resource_id: string | null;
  code: string | null;
  name: string;
  type: ResourceType;
  unit: Unit;
  quantity_per_unit: Dec;
  total_quantity: Dec;
  responsible: Responsible;
  responsible_source: string;
  /** Campos de coste: solo con permiso de costes. */
  unit_cost?: Dec;
  amount?: Dec;
  bucket?: string;
}

export interface StateItem {
  id: string;
  chapter_id: string;
  position: number;
  catalog_item_id: string | null;
  code: string | null;
  description: string;
  unit: Unit;
  quantity: Dec;
  measurement_note: string | null;
  price_source: "tariff" | "manual" | string;
  tariff_id: string | null;
  tariff_status: "ok" | "expired" | "missing" | null;
  tariff_warning: string | null;
  base_unit_price: Dec | null;
  factors_manual: boolean;
  factor_volume: Dec;
  factor_floors: Dec;
  factor_difficulty: Dec;
  factor_location: Dec;
  combined_factor: Dec;
  extras_amount: Dec;
  extras_note: string | null;
  discount_pct: Dec;
  discount_amount: Dec;
  covers_codes: string[];
  included_in_base: boolean;
  duplicate_ack: boolean;
  is_subcontract: boolean;
  notes: string | null;
  unit_price: Dec | null;
  base_amount: Dec;
  discount: Dec;
  final_amount: Dec;
  price_status: "ok" | "missing" | "included" | string;
  resources: StateResource[];
  overrides: Assignments;
  /** Campos de coste: solo con permiso de costes. */
  manual_unit_cost?: Dec | null;
  estimated_unit_cost?: Dec | null;
  cost_source?: string;
  direct_cost?: Dec;
  subcontract_cost?: Dec;
  imputable_cost?: Dec;
  client_supplied_value?: Dec;
  excluded_value?: Dec;
  profit?: Dec;
  margin_pct?: Dec | null;
}

export interface StateChapter {
  id: string;
  position: number;
  code: string | null;
  name: string;
  subtotal: Dec;
  cost?: Dec;
}

export interface StateVersion {
  id: string;
  quote_id: string;
  version_number: number;
  parent_version_id: string | null;
  status: VersionStatus;
  mode: QuoteMode;
  offer_format: OfferFormat;
  price_date: string;
  surface_m2: Dec | null;
  floors: number | null;
  difficulty: Difficulty | null;
  province: string | null;
  discount_pct: Dec;
  discount_amount: Dec;
  discount_note: string | null;
  tax_mode: TaxMode;
  tax_rate: Dec;
  tax_validated: boolean;
  validity_days: number;
  payment_terms: string | null;
  execution_time: string | null;
  conditions: string | null;
  exclusions: string | null;
  approval_status: "not_required" | "required" | "approved";
  approval_note: string | null;
  approved_at: string | null;
  lock_version: number;
  issued_at: string | null;
  valid_until: string | null;
  snapshot_hash: string | null;
  created_at: string;
  updated_at: string;
  /** Parámetros internos: solo con permiso de costes. */
  target_margin_pct?: Dec;
  min_margin_pct?: Dec;
  max_discount_pct?: Dec;
  indirect_cost_pct?: Dec;
  notes_internal?: string | null;
}

export interface StateTotals {
  subtotal: Dec;
  discount_total: Dec;
  discount_effective_pct: Dec;
  taxable_base: Dec;
  tax_mode: TaxMode;
  tax_mode_label: string;
  tax_rate: Dec;
  tax_amount: Dec;
  total: Dec;
  tax_legal_note: string | null;
}

export interface Scenario {
  discount_pct: Dec;
  price: Dec;
  profit: Dec;
  margin_pct: Dec | null;
  markup_pct: Dec | null;
  status: "ok" | "approval" | "below_min" | "loss";
}

export interface StateEconomics {
  direct_cost: Dec;
  subcontract_cost: Dec;
  indirect_cost: Dec;
  total_cost: Dec;
  client_supplied_value: Dec;
  excluded_value: Dec;
  pending_value: Dec;
  cost_by_type: Record<string, Dec>;
  profit: Dec;
  margin_pct: Dec | null;
  markup_pct: Dec | null;
  target_price: Dec | null;
  min_price: Dec | null;
  below_min_price: boolean;
  cost_complete: boolean;
  max_discount_pct_for_min_margin: Dec | null;
  scenarios: Scenario[];
}

export interface Notice {
  code: string;
  message: string;
  severity: "blocking" | "warning" | "info";
  item_id?: string | null;
}

export interface Obligation {
  name: string;
  type: ResourceType;
  unit: Unit;
  quantity: Dec;
  responsible: Responsible;
  responsible_label: string;
}

export interface QuoteState {
  quote: {
    id: string;
    number: string;
    title: string;
    status: QuoteStatus;
    client_id: string;
    client_name: string;
    project_id: string | null;
    project_name: string | null;
    project_code: string | null;
    owner_id: string;
    owner_name: string | null;
    current_version_id: string | null;
    accepted_version_id: string | null;
    is_demo: boolean;
  };
  version: StateVersion;
  chapters: StateChapter[];
  items: StateItem[];
  global_assignments: Assignments;
  totals: StateTotals;
  /** Ausente para usuarios sin permiso de costes. */
  economics?: StateEconomics;
  approval: { required: boolean; status: string; reasons: string[] };
  notices: Notice[];
  obligations: Obligation[];
  can: { view_costs: boolean; edit: boolean; issue: boolean; approve: boolean; new_version: boolean };
}

/* ------------------------------------------------------------------ CRM e informes */

export interface Activity {
  id: string;
  quote_id: string | null;
  client_id: string | null;
  type: ActivityType;
  subject: string;
  notes: string | null;
  due_at: string | null;
  completed_at: string | null;
  outcome: string | null;
  user_id: string;
  user_name: string | null;
  quote_number: string | null;
  client_name: string | null;
  created_at: string;
}

export interface PipelineColumn {
  status: QuoteStatus;
  label: string;
  count: number;
  amount: Dec;
  quotes: QuoteRow[];
}

export interface DashboardTask {
  kind: "activity" | "next_action" | "overdue_offer" | "approval" | "draft";
  title: string;
  detail: string | null;
  due: string | null;
  quote_id: string | null;
  version_id: string | null;
  activity_id: string | null;
}

export interface Dashboard {
  period_from: string;
  period_to: string;
  quotes_count: number;
  offers_count: number;
  won_count: number;
  offered_amount: Dec;
  contracted_amount: Dec;
  open_amount: Dec;
  conversion_rate: Dec | null;
  conversion_rate_amount: Dec | null;
  /** Nulos para usuarios sin permiso de costes. */
  avg_margin_offered: Dec | null;
  avg_margin_won: Dec | null;
  by_status: { status: QuoteStatus; label: string; count: number; amount: Dec }[];
  monthly: { month: string; offered: Dec; contracted: Dec }[];
  tasks: DashboardTask[];
  recent: {
    id: string;
    version_id: string | null;
    number: string;
    title: string;
    client_name: string;
    status: QuoteStatus;
    taxable_base: Dec | null;
    updated_at: string;
  }[];
  parameters_pending_validation: boolean;
}

export interface ConversionRow {
  key: string;
  label: string;
  quotes: number;
  offered: number;
  won: number;
  lost: number;
  offered_amount: Dec;
  won_amount: Dec;
  conversion_rate: Dec | null;
  margin_pct?: Dec | null;
}

export interface ProfitabilityRow {
  project_id: string;
  code: string;
  name: string;
  client_name: string;
  status: ProjectStatus;
  quote_number: string | null;
  contract_amount: Dec | null;
  estimated_cost: Dec | null;
  actual_cost: Dec;
  estimated_margin_pct: Dec | null;
  actual_margin_pct: Dec | null;
  cost_deviation: Dec | null;
  cost_deviation_pct: Dec | null;
  by_category: { category: string; estimated: Dec; actual: Dec; deviation: Dec }[];
}

export interface ActualCost {
  id: string;
  project_id: string;
  project_name: string | null;
  resource_id: string | null;
  category: CostCategory;
  description: string;
  cost_date: string;
  quantity: Dec | null;
  unit_cost: Dec | null;
  amount: Dec;
  supplier: string | null;
  document_ref: string | null;
  created_at: string;
}

/* ------------------------------------------------------------------ Administración */

export interface CompanySettings {
  quote_prefix: string;
  target_margin_pct: Dec;
  min_margin_pct: Dec;
  max_discount_pct: Dec;
  indirect_cost_pct: Dec;
  default_tax_mode: TaxMode;
  default_tax_rate: Dec;
  validity_days: number;
  payment_terms: string;
  execution_time: string;
  conditions: string;
  exclusions: string;
  bank_account: string;
  pdf_footer: string;
  parameters_validated: boolean;
}

export interface Company {
  id: string;
  name: string;
  legal_name: string;
  tax_id: string | null;
  address: string | null;
  city: string | null;
  province: string | null;
  postal_code: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  is_demo: boolean;
  /** Solo para quien puede configurar la empresa o ver costes. */
  settings: CompanySettings | null;
}

export interface Role {
  id: string;
  name: string;
  description: string | null;
  permissions: Permission[];
  is_system: boolean;
  users_count: number;
}

export interface UserRow {
  id: string;
  email: string;
  full_name: string;
  role_id: string;
  role_name: string | null;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AuditEntry {
  id: string;
  user_name: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  summary: string | null;
  changes: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
}

export interface ImportField {
  key: string;
  label: string;
  required: boolean;
}

export interface ImportEntity {
  key: string;
  label: string;
  fields: ImportField[];
}

export interface ImportUpload {
  job_id: string;
  entity: string;
  filename: string;
  total_rows: number;
  columns: string[];
  sample: Record<string, string>[];
  suggested_mapping: Record<string, string | null>;
  fields: ImportField[];
}

export interface ImportRow {
  row: number;
  status: "valid" | "duplicate" | "error";
  messages: string[];
  values: Record<string, unknown>;
}

export interface ImportPreview {
  valid: number;
  duplicates: number;
  errors: number;
  rows: ImportRow[];
}

export interface ImportCommit {
  created: number;
  duplicates: number;
  errors: number;
  skipped_rows: ImportRow[];
}

export interface ImportJob {
  id: string;
  entity: string;
  filename: string;
  status: string;
  user_name: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
  committed_at: string | null;
}
