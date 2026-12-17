"""Rol de aplicación, Row Level Security, funciones de autenticación e inmutabilidad de ofertas emitidas.

Revision ID: 0002
Revises: 0001
"""
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

TENANT_TABLES = [
    "roles", "users", "password_reset_tokens", "audit_logs", "import_jobs", "clients", "client_contacts",
    "projects", "resources", "catalog_items", "catalog_item_resources", "price_tariffs", "tariff_rules",
    "quote_headers", "quote_versions", "quote_chapters", "quote_items", "item_resources", "material_assignments",
    "quote_calculations", "quote_documents", "quote_templates", "sales_activities", "quote_status_history",
    "actual_costs", "quote_sequences",
]
VERSION_CHILDREN = ["quote_chapters", "quote_items", "item_resources", "material_assignments", "quote_calculations"]
APP_ROLE = "structia_app"


def upgrade() -> None:
    # --- Rol de aplicación: sin propiedad de tablas ni BYPASSRLS ---------------------------
    op.execute(f"""
        DO $$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
                CREATE ROLE {APP_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
            END IF;
        END $$;
    """)
    op.execute(f"GRANT USAGE ON SCHEMA public TO {APP_ROLE}")
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {APP_ROLE}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {APP_ROLE}")
    op.execute(f"REVOKE ALL ON alembic_version FROM {APP_ROLE}")
    # Las empresas solo se crean o eliminan desde la consola de administración.
    op.execute(f"REVOKE INSERT, DELETE ON companies FROM {APP_ROLE}")

    # --- Contexto de empresa y políticas RLS ----------------------------------------------
    op.execute("""
        CREATE FUNCTION app_current_company() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT NULLIF(current_setting('app.current_company_id', true), '')::uuid $$;
    """)
    for table in TENANT_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"""
            CREATE POLICY tenant_isolation ON {table}
            USING (company_id = app_current_company())
            WITH CHECK (company_id = app_current_company())
        """)
    op.execute("ALTER TABLE companies ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY tenant_isolation ON companies
        USING (id = app_current_company()) WITH CHECK (id = app_current_company())
    """)

    # --- Autenticación: única vía para localizar un usuario antes de conocer su empresa ----
    op.execute("""
        CREATE FUNCTION auth_find_user(p_email text) RETURNS TABLE(user_id uuid, company_id uuid)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
        $$ SELECT u.id, u.company_id FROM users u WHERE lower(u.email) = lower(p_email) $$;
    """)
    op.execute("""
        CREATE FUNCTION auth_find_reset_token(p_hash text) RETURNS TABLE(token_id uuid, user_id uuid, company_id uuid)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
        $$ SELECT t.id, t.user_id, t.company_id FROM password_reset_tokens t
           WHERE t.token_hash = p_hash AND t.used_at IS NULL AND t.expires_at > now() $$;
    """)
    for fn in ("auth_find_user(text)", "auth_find_reset_token(text)"):
        op.execute(f"REVOKE ALL ON FUNCTION {fn} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {fn} TO {APP_ROLE}")

    # --- Inmutabilidad de versiones emitidas ------------------------------------------------
    op.execute("""
        CREATE FUNCTION quote_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                IF OLD.status <> 'draft' THEN
                    RAISE EXCEPTION 'VERSION_LOCKED: una versión emitida no puede eliminarse' USING ERRCODE = '23514';
                END IF;
                RETURN OLD;
            END IF;
            IF OLD.status <> 'draft' THEN
                IF NEW.status = 'draft' THEN
                    RAISE EXCEPTION 'VERSION_LOCKED: una versión emitida no puede volver a borrador' USING ERRCODE = '23514';
                END IF;
                IF (to_jsonb(NEW) - 'status' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN
                    RAISE EXCEPTION 'VERSION_LOCKED: una versión emitida es inmutable' USING ERRCODE = '23514';
                END IF;
            END IF;
            RETURN NEW;
        END $$;
    """)
    op.execute("""
        CREATE TRIGGER trg_quote_version_guard BEFORE UPDATE OR DELETE ON quote_versions
        FOR EACH ROW EXECUTE FUNCTION quote_version_guard()
    """)
    op.execute("""
        CREATE FUNCTION quote_child_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
        DECLARE
            v_status text;
        BEGIN
            IF TG_OP IN ('UPDATE', 'DELETE') THEN
                SELECT status INTO v_status FROM quote_versions WHERE id = OLD.version_id;
                IF v_status IS NOT NULL AND v_status <> 'draft' THEN
                    RAISE EXCEPTION 'VERSION_LOCKED: la versión está emitida y no admite cambios' USING ERRCODE = '23514';
                END IF;
            END IF;
            IF TG_OP IN ('INSERT', 'UPDATE') THEN
                SELECT status INTO v_status FROM quote_versions WHERE id = NEW.version_id;
                IF v_status IS NOT NULL AND v_status <> 'draft' THEN
                    RAISE EXCEPTION 'VERSION_LOCKED: la versión está emitida y no admite cambios' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END IF;
            RETURN OLD;
        END $$;
    """)
    for table in VERSION_CHILDREN:
        op.execute(f"""
            CREATE TRIGGER trg_{table}_guard BEFORE INSERT OR UPDATE OR DELETE ON {table}
            FOR EACH ROW EXECUTE FUNCTION quote_child_guard()
        """)

    # --- Tablas de solo inserción -----------------------------------------------------------
    # El borrado solo se admite como cascada cuando el registro padre ya no existe.
    op.execute("""
        CREATE FUNCTION append_only_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
        DECLARE
            parent_exists boolean;
        BEGIN
            IF TG_OP = 'DELETE' THEN
                EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = ($1).%I)', TG_ARGV[0], TG_ARGV[1])
                    INTO parent_exists USING OLD;
                IF NOT parent_exists THEN
                    RETURN OLD;
                END IF;
            END IF;
            RAISE EXCEPTION 'APPEND_ONLY: % es un registro histórico inmutable', TG_TABLE_NAME USING ERRCODE = '23514';
        END $$;
    """)
    for table, parent, column in [
        ("audit_logs", "companies", "company_id"),
        ("quote_status_history", "quote_headers", "quote_id"),
        ("quote_documents", "companies", "company_id"),
    ]:
        op.execute(f"""
            CREATE TRIGGER trg_{table}_append_only BEFORE UPDATE OR DELETE ON {table}
            FOR EACH ROW EXECUTE FUNCTION append_only_guard('{parent}', '{column}')
        """)


def downgrade() -> None:
    for table in ("audit_logs", "quote_status_history", "quote_documents"):
        op.execute(f"DROP TRIGGER IF EXISTS trg_{table}_append_only ON {table}")
    op.execute("DROP FUNCTION IF EXISTS append_only_guard()")
    for table in VERSION_CHILDREN:
        op.execute(f"DROP TRIGGER IF EXISTS trg_{table}_guard ON {table}")
    op.execute("DROP FUNCTION IF EXISTS quote_child_guard()")
    op.execute("DROP TRIGGER IF EXISTS trg_quote_version_guard ON quote_versions")
    op.execute("DROP FUNCTION IF EXISTS quote_version_guard()")
    op.execute("DROP FUNCTION IF EXISTS auth_find_reset_token(text)")
    op.execute("DROP FUNCTION IF EXISTS auth_find_user(text)")
    for table in [*TENANT_TABLES, "companies"]:
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
    op.execute("DROP FUNCTION IF EXISTS app_current_company()")
