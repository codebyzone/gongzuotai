import type Database from 'better-sqlite3'

interface Migration {
  version: number
  name: string
  sql?: string
  apply?: (db: Database.Database) => void
  foreignKeysOff?: boolean
}

const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial-schema',
    sql: `
      CREATE TABLE IF NOT EXISTS creations (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN ('article','image','title','marketing','xiaohongshu','video-placeholder')),
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        body_md TEXT NOT NULL DEFAULT '',
        body_html TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','queued','archived')),
        template_id TEXT,
        model_id TEXT,
        prompt TEXT NOT NULL DEFAULT '',
        params_json TEXT NOT NULL DEFAULT '{}',
        source TEXT NOT NULL DEFAULT 'user' CHECK(source IN ('user','ai')),
        is_favorite INTEGER NOT NULL DEFAULT 0 CHECK(is_favorite IN (0, 1)),
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_creations_type_time ON creations(type, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_creations_status_time ON creations(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS creation_revisions (
        id TEXT PRIMARY KEY,
        creation_id TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
        revision_no INTEGER NOT NULL,
        body_md TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(creation_id, revision_no)
      );

      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('image','file','prompt','document')),
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        relative_path TEXT NOT NULL DEFAULT '',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        width INTEGER,
        height INTEGER,
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_creation_id TEXT REFERENCES creations(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_assets_kind_time ON assets(kind, created_at DESC);

      CREATE TABLE IF NOT EXISTS templates (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cover_asset_id TEXT,
        prompt_template TEXT NOT NULL,
        fields_json TEXT NOT NULL DEFAULT '[]',
        is_builtin INTEGER NOT NULL DEFAULT 0 CHECK(is_builtin IN (0, 1)),
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_templates_category ON templates(category);

      CREATE TABLE IF NOT EXISTS inspirations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        prompt_template TEXT NOT NULL,
        category TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        cover_asset_id TEXT,
        is_builtin INTEGER NOT NULL DEFAULT 0 CHECK(is_builtin IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        client_request_id TEXT UNIQUE,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        creation_id TEXT REFERENCES creations(id) ON DELETE SET NULL,
        model_id TEXT,
        error_code TEXT,
        error_message TEXT,
        input_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT NOT NULL DEFAULT '{}',
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS usage_records (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        provider TEXT,
        model_id TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        reported_cost REAL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS publish_items (
        id TEXT PRIMARY KEY,
        creation_id TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        export_path TEXT,
        external_url TEXT,
        exported_at TEXT,
        published_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'creation-cover-asset',
    sql: `
      ALTER TABLE creations ADD COLUMN cover_asset_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_creations_cover_asset ON creations(cover_asset_id);
    `,
  },
  {
    version: 3,
    name: 'tags-on-creations',
    sql: `
      ALTER TABLE creations ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: 4,
    name: 'graphic-session',
    sql: `
      CREATE TABLE IF NOT EXISTS graphic_sessions (
        id TEXT PRIMARY KEY,
        source_text TEXT NOT NULL DEFAULT '',
        topic TEXT NOT NULL DEFAULT '',
        page_count INTEGER NOT NULL DEFAULT 4,
        text_pick TEXT NOT NULL DEFAULT '',
        image_pick TEXT NOT NULL DEFAULT '',
        storyboard_json TEXT,
        pages_json TEXT NOT NULL DEFAULT '[]',
        session_id TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 5,
    name: 'task-client-request-id',
    apply: (db) => {
      const columns = db.pragma('table_info(tasks)') as Array<{ name: string }>
      if (!columns.some((column) => column.name === 'client_request_id')) {
        db.exec('ALTER TABLE tasks ADD COLUMN client_request_id TEXT')
      }
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client_request_id ON tasks(client_request_id)')
    },
  },
  {
    version: 6,
    name: 'persistent-generation-queue',
    apply: (db) => {
      const columns = db.pragma('table_info(tasks)') as Array<{ name: string }>
      const addColumn = (name: string, sql: string) => {
        if (!columns.some((column) => column.name === name)) db.exec(sql)
      }
      addColumn('priority', 'ALTER TABLE tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0')
      addColumn('attempt', 'ALTER TABLE tasks ADD COLUMN attempt INTEGER NOT NULL DEFAULT 0')
      addColumn('retry_count', 'ALTER TABLE tasks ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0')
      addColumn('max_attempts', 'ALTER TABLE tasks ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 1')
      addColumn('available_at', 'ALTER TABLE tasks ADD COLUMN available_at TEXT')
      addColumn('queue_payload_json', "ALTER TABLE tasks ADD COLUMN queue_payload_json TEXT")
      addColumn('heartbeat_at', 'ALTER TABLE tasks ADD COLUMN heartbeat_at TEXT')
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_tasks_queue_claim
        ON tasks(status, available_at, priority DESC, created_at ASC)
      `)
    },
  },
  {
    version: 7,
    name: 'publish-history-and-versions',
    apply: (db) => {
      const taskColumns = db.pragma('table_info(tasks)') as Array<{ name: string }>
      if (!taskColumns.some((column) => column.name === 'retry_count')) {
        db.exec('ALTER TABLE tasks ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0')
      }
      const columns = db.pragma('table_info(publish_items)') as Array<{ name: string }>
      const addColumn = (name: string, sql: string) => {
        if (!columns.some((column) => column.name === name)) db.exec(sql)
      }
      addColumn('external_id', 'ALTER TABLE publish_items ADD COLUMN external_id TEXT')
      addColumn('last_error', 'ALTER TABLE publish_items ADD COLUMN last_error TEXT')
      addColumn('retry_count', 'ALTER TABLE publish_items ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0')
      addColumn('last_checked_at', 'ALTER TABLE publish_items ADD COLUMN last_checked_at TEXT')
      db.exec(`
        CREATE TABLE IF NOT EXISTS publish_attempts (
          id TEXT PRIMARY KEY,
          publish_item_id TEXT REFERENCES publish_items(id) ON DELETE CASCADE,
          platform TEXT NOT NULL,
          action TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('running','success','failed')),
          media_id TEXT,
          error_message TEXT,
          retry_no INTEGER NOT NULL DEFAULT 0,
          request_json TEXT NOT NULL DEFAULT '{}',
          result_json TEXT NOT NULL DEFAULT '{}',
          started_at TEXT NOT NULL,
          finished_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_publish_attempts_item_time ON publish_attempts(publish_item_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS publish_versions (
          id TEXT PRIMARY KEY,
          publish_item_id TEXT NOT NULL REFERENCES publish_items(id) ON DELETE CASCADE,
          version_no INTEGER NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          body_md TEXT NOT NULL DEFAULT '',
          body_html TEXT NOT NULL DEFAULT '',
          snapshot_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          UNIQUE(publish_item_id, version_no)
        );
        CREATE INDEX IF NOT EXISTS idx_publish_versions_item_no ON publish_versions(publish_item_id, version_no DESC);
      `)
    },
  },
  {
    version: 8,
    name: 'publish-scheduled-at',
    apply: (db) => {
      const columns = db.pragma('table_info(publish_items)') as Array<{ name: string }>
      if (!columns.some((column) => column.name === 'scheduled_at')) {
        db.exec('ALTER TABLE publish_items ADD COLUMN scheduled_at TEXT')
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_publish_items_scheduled ON publish_items(scheduled_at)')
    },
  },
  {
    version: 9,
    name: 'storybook-p0',
    sql: `
      CREATE TABLE storybooks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        settings_json TEXT NOT NULL,
        consent_json TEXT,
        story_bible_json TEXT,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
        plan_revision INTEGER NOT NULL DEFAULT 0,
        desired_plan_version INTEGER NOT NULL DEFAULT 0,
        confirmed_plan_revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX idx_storybooks_updated ON storybooks(deleted_at, updated_at DESC);

      CREATE TABLE storybook_characters (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL UNIQUE REFERENCES storybooks(id) ON DELETE CASCADE,
        description TEXT NOT NULL DEFAULT '',
        source_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        reference_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        reference_version INTEGER NOT NULL DEFAULT 0,
        desired_version INTEGER NOT NULL DEFAULT 0,
        locked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE storybook_pages (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES storybooks(id) ON DELETE CASCADE,
        page_no INTEGER NOT NULL CHECK(page_no BETWEEN 0 AND 20),
        page_type TEXT NOT NULL CHECK(page_type IN ('cover','story')),
        title TEXT NOT NULL,
        body_text TEXT NOT NULL,
        visual_brief TEXT NOT NULL,
        character_ids_json TEXT NOT NULL,
        scene TEXT NOT NULL,
        composition TEXT NOT NULL,
        prompt TEXT NOT NULL,
        image_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        image_revision INTEGER NOT NULL DEFAULT 0,
        text_revision INTEGER NOT NULL DEFAULT 1,
        desired_image_version INTEGER NOT NULL DEFAULT 0,
        generated_character_version INTEGER,
        image_status TEXT NOT NULL DEFAULT 'idle' CHECK(image_status IN
          ('idle','queued','running','paused','success','failed','cancelled','stale')),
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK((page_no = 0 AND page_type = 'cover') OR (page_no > 0 AND page_type = 'story')),
        UNIQUE(book_id, page_no)
      );

      CREATE TABLE storybook_task_links (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
        book_id TEXT NOT NULL REFERENCES storybooks(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES storybook_pages(id) ON DELETE CASCADE,
        character_id TEXT REFERENCES storybook_characters(id) ON DELETE CASCADE,
        operation TEXT NOT NULL CHECK(operation IN ('character','plan','illustration')),
        input_revision INTEGER NOT NULL,
        target_version INTEGER NOT NULL,
        plan_revision INTEGER NOT NULL,
        character_version INTEGER NOT NULL,
        applied_at TEXT,
        created_at TEXT NOT NULL,
        CHECK((operation = 'illustration' AND page_id IS NOT NULL)
          OR (operation IN ('character','plan') AND page_id IS NULL)),
        CHECK(operation != 'character' OR character_id IS NOT NULL)
      );
      CREATE INDEX idx_storybook_tasks_book ON storybook_task_links(book_id, applied_at);
      CREATE INDEX idx_storybook_tasks_page ON storybook_task_links(page_id, operation);

      ALTER TABLE assets ADD COLUMN private_book_id TEXT REFERENCES storybooks(id);
      ALTER TABLE assets ADD COLUMN private_purpose TEXT CHECK(private_purpose IN ('source','reference','illustration'));
      CREATE INDEX idx_assets_private_book ON assets(private_book_id);
    `,
  },
  {
    version: 10,
    name: 'storybook-p1-revisions-exports',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE storybook_pages_v10 (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES storybooks(id) ON DELETE CASCADE,
        page_no INTEGER NOT NULL CHECK(page_no >= 0),
        page_type TEXT NOT NULL CHECK(page_type IN ('cover','story')),
        title TEXT NOT NULL,
        body_text TEXT NOT NULL,
        visual_brief TEXT NOT NULL,
        character_ids_json TEXT NOT NULL,
        scene TEXT NOT NULL,
        composition TEXT NOT NULL,
        prompt TEXT NOT NULL,
        image_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        image_revision INTEGER NOT NULL DEFAULT 0,
        text_revision INTEGER NOT NULL DEFAULT 1,
        desired_image_version INTEGER NOT NULL DEFAULT 0,
        generated_character_version INTEGER,
        image_status TEXT NOT NULL DEFAULT 'idle' CHECK(image_status IN
          ('idle','queued','running','paused','success','failed','cancelled','stale')),
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK((page_no = 0 AND page_type = 'cover') OR (page_no > 0 AND page_type = 'story')),
        UNIQUE(book_id, page_no)
      );
      INSERT INTO storybook_pages_v10 SELECT * FROM storybook_pages;
      DROP TABLE storybook_pages;
      ALTER TABLE storybook_pages_v10 RENAME TO storybook_pages;

      CREATE TABLE storybook_page_revisions (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES storybooks(id) ON DELETE CASCADE,
        page_id TEXT NOT NULL REFERENCES storybook_pages(id) ON DELETE CASCADE,
        revision_no INTEGER NOT NULL CHECK(revision_no > 0),
        title TEXT NOT NULL,
        body_text TEXT NOT NULL,
        visual_brief TEXT NOT NULL,
        prompt TEXT NOT NULL,
        image_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        character_version INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE(page_id, revision_no)
      );
      CREATE INDEX idx_storybook_page_revisions_page ON storybook_page_revisions(page_id, revision_no DESC);

      CREATE TABLE storybook_exports (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES storybooks(id) ON DELETE CASCADE,
        format TEXT NOT NULL CHECK(format IN ('pdf','html','zip','markdown')),
        variant TEXT NOT NULL DEFAULT 'full' CHECK(variant IN ('full','images')),
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL DEFAULT '',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        book_revision INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','success','failed')),
        error_message TEXT,
        missing_pages_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_storybook_exports_book ON storybook_exports(book_id, created_at DESC);
    `,
  },
  {
    version: 11,
    name: 'storybook-p2-bilingual-audio',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE assets_v11 (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('image','file','prompt','document')),
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        relative_path TEXT NOT NULL DEFAULT '',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        width INTEGER,
        height INTEGER,
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_creation_id TEXT REFERENCES creations(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        private_book_id TEXT REFERENCES storybooks(id),
        private_purpose TEXT CHECK(private_purpose IN ('source','reference','illustration','audio'))
      );
      INSERT INTO assets_v11 (
        id, kind, name, mime_type, relative_path, size_bytes, width, height,
        tags_json, source_creation_id, created_at, deleted_at, private_book_id, private_purpose
      ) SELECT
        id, kind, name, mime_type, relative_path, size_bytes, width, height,
        tags_json, source_creation_id, created_at, deleted_at, private_book_id, private_purpose
      FROM assets;
      DROP TABLE assets;
      ALTER TABLE assets_v11 RENAME TO assets;
      CREATE INDEX idx_assets_kind_time ON assets(kind, created_at DESC);
      CREATE INDEX idx_assets_private_book ON assets(private_book_id);

      CREATE TABLE storybook_task_links_v11 (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
        book_id TEXT NOT NULL REFERENCES storybooks(id) ON DELETE CASCADE,
        page_id TEXT REFERENCES storybook_pages(id) ON DELETE CASCADE,
        character_id TEXT REFERENCES storybook_characters(id) ON DELETE CASCADE,
        operation TEXT NOT NULL CHECK(operation IN ('character','plan','illustration','translation','narration')),
        input_revision INTEGER NOT NULL,
        target_version INTEGER NOT NULL,
        plan_revision INTEGER NOT NULL,
        character_version INTEGER NOT NULL,
        applied_at TEXT,
        created_at TEXT NOT NULL,
        CHECK((operation IN ('illustration','translation','narration') AND page_id IS NOT NULL)
          OR (operation IN ('character','plan') AND page_id IS NULL)),
        CHECK(operation != 'character' OR character_id IS NOT NULL)
      );
      INSERT INTO storybook_task_links_v11 SELECT * FROM storybook_task_links;
      DROP TABLE storybook_task_links;
      ALTER TABLE storybook_task_links_v11 RENAME TO storybook_task_links;
      CREATE INDEX idx_storybook_tasks_book ON storybook_task_links(book_id, applied_at);
      CREATE INDEX idx_storybook_tasks_page ON storybook_task_links(page_id, operation);

      CREATE TABLE storybook_page_translations (
        page_id TEXT NOT NULL REFERENCES storybook_pages(id) ON DELETE CASCADE,
        language TEXT NOT NULL CHECK(language IN ('zh-CN','en-US')),
        source_text_revision INTEGER NOT NULL,
        translated_title TEXT NOT NULL DEFAULT '',
        translated_text TEXT NOT NULL DEFAULT '',
        translation_revision INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'idle' CHECK(status IN
          ('idle','queued','running','paused','success','failed','cancelled','stale')),
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        last_error TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (page_id, language)
      );
      CREATE INDEX idx_storybook_translations_page ON storybook_page_translations(page_id, language);

      CREATE TABLE storybook_page_audio (
        page_id TEXT NOT NULL REFERENCES storybook_pages(id) ON DELETE CASCADE,
        language TEXT NOT NULL CHECK(language IN ('zh-CN','en-US')),
        voice_key TEXT NOT NULL,
        source_text_revision INTEGER NOT NULL,
        audio_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'idle' CHECK(status IN
          ('idle','queued','running','paused','success','failed','cancelled','stale')),
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        last_error TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (page_id, language, voice_key)
      );
      CREATE INDEX idx_storybook_audio_page ON storybook_page_audio(page_id, language);

      CREATE TABLE storybook_reader_state (
        book_id TEXT PRIMARY KEY REFERENCES storybooks(id) ON DELETE CASCADE,
        page_no INTEGER NOT NULL DEFAULT 0 CHECK(page_no >= 0),
        language TEXT NOT NULL DEFAULT 'zh-CN' CHECK(language IN ('zh-CN','en-US','bilingual')),
        mode TEXT NOT NULL DEFAULT 'single' CHECK(mode IN ('single','spread')),
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 12,
    name: 'storybook-export-rendered-images',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE storybook_exports_v12 (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES storybooks(id) ON DELETE CASCADE,
        format TEXT NOT NULL CHECK(format IN ('pdf','html','zip','markdown')),
        variant TEXT NOT NULL DEFAULT 'full' CHECK(variant IN ('full','images','rendered-images')),
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL DEFAULT '',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        book_revision INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','success','failed')),
        error_message TEXT,
        missing_pages_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      INSERT INTO storybook_exports_v12 (
        id, book_id, format, variant, file_name, relative_path,
        size_bytes, book_revision, status, error_message, missing_pages_json, created_at
      ) SELECT
        id, book_id, format, variant, file_name, relative_path,
        size_bytes, book_revision, status, error_message, missing_pages_json, created_at
      FROM storybook_exports;
      DROP TABLE storybook_exports;
      ALTER TABLE storybook_exports_v12 RENAME TO storybook_exports;
      CREATE INDEX idx_storybook_exports_book ON storybook_exports(book_id, created_at DESC);
    `,
  },
  {
    version: 13,
    name: 'comic-studio-v1',
    sql: `
      CREATE TABLE IF NOT EXISTS comic_projects (
        id TEXT PRIMARY KEY,
        creation_id TEXT REFERENCES creations(id) ON DELETE SET NULL,
        title TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_json TEXT NOT NULL DEFAULT '[]',
        vision_json TEXT,
        settings_json TEXT NOT NULL DEFAULT '{}',
        style_snapshot_json TEXT NOT NULL DEFAULT '{}',
        plan_json TEXT,
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN
          ('draft','queued','running','paused','awaiting_confirm','completed','failed','cancelled')),
        stage TEXT NOT NULL DEFAULT 'idle',
        stage_detail TEXT NOT NULL DEFAULT '',
        error_code TEXT,
        error_message TEXT,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_comic_projects_updated ON comic_projects(deleted_at, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_comic_projects_task ON comic_projects(task_id);

      CREATE TABLE IF NOT EXISTS comic_panels (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES comic_projects(id) ON DELETE CASCADE,
        panel_index INTEGER NOT NULL CHECK(panel_index >= 1),
        scene TEXT NOT NULL DEFAULT '',
        caption TEXT NOT NULL DEFAULT '',
        dialogues_json TEXT NOT NULL DEFAULT '[]',
        prompt_json TEXT NOT NULL DEFAULT '{}',
        character_ids_json TEXT NOT NULL DEFAULT '[]',
        raw_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        composed_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        text_placement TEXT NOT NULL DEFAULT 'bottom' CHECK(text_placement IN ('none','bottom','bubble','top')),
        history_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN
          ('pending','generating','composing','completed','failed','cancelled')),
        error_code TEXT,
        error_message TEXT,
        attempt INTEGER NOT NULL DEFAULT 0,
        seed INTEGER,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, panel_index)
      );
      CREATE INDEX IF NOT EXISTS idx_comic_panels_project ON comic_panels(project_id, panel_index ASC);

      CREATE TABLE IF NOT EXISTS comic_styles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '自定义',
        schema_version INTEGER NOT NULL DEFAULT 1,
        style_json TEXT NOT NULL,
        preview_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        is_favorite INTEGER NOT NULL DEFAULT 0 CHECK(is_favorite IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_comic_styles_updated ON comic_styles(deleted_at, is_favorite DESC, updated_at DESC);

      CREATE TABLE IF NOT EXISTS comic_workflows (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        purpose TEXT NOT NULL DEFAULT 'textToImage' CHECK(purpose IN
          ('textToImage','imageToImage','styleRef','characterRef','multiRef')),
        backend_id TEXT,
        workflow_json TEXT NOT NULL,
        mapping_json TEXT NOT NULL,
        capabilities_json TEXT NOT NULL DEFAULT '["textToImage"]',
        enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
        verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_comic_workflows_backend ON comic_workflows(backend_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS comic_characters (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        reference_asset_ids_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_comic_characters_updated ON comic_characters(deleted_at, updated_at DESC);
    `,
  },
  {
    version: 14,
    name: 'gzh-studio-v1',
    sql: `
      CREATE TABLE IF NOT EXISTS gzh_projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'simple' CHECK(mode IN ('simple','professional')),
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN
          ('draft','generating','awaiting_review','paused','needs_attention','ready','cancelled','failed')),
        current_revision INTEGER NOT NULL DEFAULT 1 CHECK(current_revision >= 1),
        config_json TEXT NOT NULL DEFAULT '{}',
        current_step TEXT,
        current_detail TEXT NOT NULL DEFAULT '',
        error_code TEXT,
        error_message TEXT,
        cover_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        word_count INTEGER,
        archived_at TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_projects_list ON gzh_projects(deleted_at, archived_at, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_gzh_projects_status ON gzh_projects(status);

      CREATE TABLE IF NOT EXISTS gzh_revisions (
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        digest TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT '',
        markdown TEXT NOT NULL DEFAULT '',
        blocks_json TEXT NOT NULL DEFAULT '[]',
        theme_id TEXT NOT NULL DEFAULT 'paipiange',
        rule_version TEXT NOT NULL DEFAULT '',
        humanized INTEGER NOT NULL DEFAULT 0,
        word_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, revision)
      );

      CREATE TABLE IF NOT EXISTS gzh_pipeline_steps (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        step TEXT NOT NULL,
        input_revision INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN
          ('queued','running','succeeded','failed','cancelled','skipped','stale')),
        task_id TEXT,
        attempt INTEGER NOT NULL DEFAULT 0,
        output_json TEXT NOT NULL DEFAULT '{}',
        error_code TEXT,
        error_message TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, step, input_revision)
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_steps_project ON gzh_pipeline_steps(project_id, input_revision);

      CREATE TABLE IF NOT EXISTS gzh_sources (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        url TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        site_name TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','retrieved','failed','unavailable')),
        excerpt TEXT NOT NULL DEFAULT '',
        published_at TEXT,
        license TEXT,
        error TEXT,
        retrieved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_sources_project ON gzh_sources(project_id);

      CREATE TABLE IF NOT EXISTS gzh_facts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        claim TEXT NOT NULL,
        source_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','verified','needs_review','rejected')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gzh_quality_reports (
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        rule_version TEXT NOT NULL,
        passed INTEGER NOT NULL DEFAULT 0,
        hard_fails INTEGER NOT NULL DEFAULT 0,
        warnings INTEGER NOT NULL DEFAULT 0,
        report_json TEXT NOT NULL DEFAULT '{}',
        checked_at TEXT NOT NULL,
        PRIMARY KEY (project_id, revision)
      );

      CREATE TABLE IF NOT EXISTS gzh_wechat_syncs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        media_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(project_id, revision)
      );

      CREATE TABLE IF NOT EXISTS gzh_themes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        tokens_json TEXT NOT NULL DEFAULT '{}',
        is_builtin INTEGER NOT NULL DEFAULT 1 CHECK(is_builtin IN (0,1)),
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO gzh_themes (id, name, tokens_json, is_builtin, updated_at) VALUES
        ('paipiange', '拍片哥简洁·暖棕金', '{}', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('olive', '橄榄手记', '{}', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('brief', '原生清爽', '{}', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

      CREATE TABLE IF NOT EXISTS gzh_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        is_builtin INTEGER NOT NULL DEFAULT 0 CHECK(is_builtin IN (0,1)),
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 15,
    name: 'gzh-sticker-packs-p1-4',
    sql: `
      CREATE TABLE IF NOT EXISTS gzh_sticker_packs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        source_revision INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL DEFAULT '',
        aspect_ratio TEXT NOT NULL DEFAULT '3:4',
        theme_id TEXT NOT NULL DEFAULT 'paipiange',
        cards_json TEXT NOT NULL DEFAULT '[]',
        wechat_media_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_sticker_packs_project ON gzh_sticker_packs(project_id, updated_at DESC);
    `,
  },
  {
    version: 16,
    name: 'gzh-rewrites-and-insights-p2',
    sql: `
      CREATE TABLE IF NOT EXISTS gzh_rewrites (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES gzh_projects(id) ON DELETE CASCADE,
        source_revision INTEGER NOT NULL,
        platform TEXT NOT NULL CHECK(platform IN ('xiaohongshu','douyin','x')),
        creation_id TEXT REFERENCES creations(id) ON DELETE SET NULL,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        structured_json TEXT NOT NULL DEFAULT '{}',
        sources_count INTEGER NOT NULL DEFAULT 0,
        facts_count INTEGER NOT NULL DEFAULT 0,
        similarity_score REAL NOT NULL DEFAULT 0,
        similarity_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_rewrites_project ON gzh_rewrites(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS gzh_account_insights (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        account_name TEXT NOT NULL DEFAULT '',
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('official_api','browser_readonly','manual_import')),
        fetched_at TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '[]',
        missing_fields_json TEXT NOT NULL DEFAULT '[]',
        baseline_json TEXT NOT NULL DEFAULT '{}',
        insights_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_insights_account ON gzh_account_insights(account_id, fetched_at DESC);

      CREATE TABLE IF NOT EXISTS gzh_insight_lessons (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        suggestion TEXT NOT NULL,
        basis TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','dismissed')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_lessons_status ON gzh_insight_lessons(status, updated_at DESC);
    `,
  },
  {
    version: 17,
    name: 'gzh-local-schedules-p3',
    sql: `
      CREATE TABLE IF NOT EXISTS gzh_schedules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        account_id TEXT NOT NULL DEFAULT '',
        timezone TEXT NOT NULL,
        frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekdays','weekly')),
        run_time TEXT NOT NULL,
        weekday INTEGER NOT NULL DEFAULT 1,
        topic_scope TEXT NOT NULL,
        style_id TEXT NOT NULL,
        theme_id TEXT,
        generate_images INTEGER NOT NULL DEFAULT 0,
        image_count INTEGER NOT NULL DEFAULT 2,
        daily_limit INTEGER NOT NULL DEFAULT 1,
        budget_note TEXT NOT NULL DEFAULT '',
        missed_policy TEXT NOT NULL DEFAULT 'skip' CHECK(missed_policy IN ('skip','catch_up')),
        allow_wechat_draft_sync INTEGER NOT NULL DEFAULT 0,
        text_backend_id TEXT,
        image_backend_id TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','cancelled')),
        next_run_at TEXT,
        last_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_schedules_status ON gzh_schedules(status, next_run_at);

      CREATE TABLE IF NOT EXISTS gzh_schedule_runs (
        id TEXT PRIMARY KEY,
        schedule_id TEXT NOT NULL REFERENCES gzh_schedules(id) ON DELETE CASCADE,
        run_at TEXT NOT NULL,
        run_date TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','running','draft_ready','failed','skipped','cancelled')),
        project_id TEXT REFERENCES gzh_projects(id) ON DELETE SET NULL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(schedule_id, run_at)
      );
      CREATE INDEX IF NOT EXISTS idx_gzh_schedule_runs_daily ON gzh_schedule_runs(schedule_id, run_date);
    `,
  },
  {
    version: 18,
    name: 'gzh-dual-styles-revision-snapshot',
    apply(db) {
      const cols = new Set(
        (db.prepare('PRAGMA table_info(gzh_revisions)').all() as Array<{ name: string }>).map((row) => row.name),
      )
      const additions: Array<[string, string]> = [
        ['style_id', 'TEXT'],
        ['style_version', 'TEXT'],
        ['rule_digest', 'TEXT'],
        ['resolved_options_json', 'TEXT'],
        ['client_request_id', 'TEXT'],
      ]
      for (const [col, type] of additions) {
        if (!cols.has(col)) db.exec(`ALTER TABLE gzh_revisions ADD COLUMN ${col} ${type}`)
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_gzh_revisions_client_req ON gzh_revisions(project_id, client_request_id)')
    },
  },
  {
    version: 19,
    name: 'muse-remote-jobs',
    sql: `
      CREATE TABLE IF NOT EXISTS muse_remote_jobs (
        local_task_id TEXT NOT NULL,
        item_key TEXT NOT NULL,
        backend_id TEXT NOT NULL,
        endpoint_fingerprint TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        remote_task_id TEXT,
        phase TEXT NOT NULL CHECK(phase IN
          ('prepared','submitting','submitted','polling','downloading','saved','unknown','failed','cancelled_local')),
        remote_status TEXT,
        asset_id TEXT,
        last_error_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (local_task_id, item_key)
      );
      CREATE INDEX IF NOT EXISTS idx_muse_remote_jobs_backend ON muse_remote_jobs(backend_id, updated_at DESC);
    `,
  },
  {
    version: 20,
    name: 'hotspot-radar-v1',
    sql: `
      CREATE TABLE IF NOT EXISTS hotspot_cache (
        cache_key TEXT PRIMARY KEY,
        query_json TEXT NOT NULL,
        items_json TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hotspot_cache_expiry ON hotspot_cache(expires_at);
      CREATE TABLE IF NOT EXISTS hotspot_favorites (
        topic_id TEXT PRIMARY KEY,
        topic_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'saved' CHECK(status IN ('saved','drafted','used')),
        note TEXT NOT NULL DEFAULT '',
        gzh_project_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hotspot_favorites_updated ON hotspot_favorites(updated_at DESC);
      CREATE TABLE IF NOT EXISTS hotspot_usage (
        usage_day TEXT PRIMARY KEY,
        attempted INTEGER NOT NULL DEFAULT 0 CHECK(attempted >= 0)
      );
    `,
  },
  {
    version: 21,
    name: 'inspiration-saves',
    sql: `
      CREATE TABLE IF NOT EXISTS inspiration_saves (
        id TEXT PRIMARY KEY,
        source_url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT '',
        source_platform TEXT NOT NULL CHECK(source_platform IN ('gzh','xhs','hotspot')),
        source_label TEXT NOT NULL DEFAULT '',
        cover_url TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inspiration_saves_created ON inspiration_saves(created_at DESC);
    `,
  },
  {
    version: 22,
    name: 'openmontage-video-studio-v1',
    sql: `
      CREATE TABLE IF NOT EXISTS video_projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        pipeline TEXT NOT NULL CHECK(length(pipeline) > 0),
        engine_commit TEXT NOT NULL CHECK(length(engine_commit) > 0),
        manifest_hash TEXT NOT NULL DEFAULT '',
        agent_kind TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
        status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN
          ('draft','queued','running','awaiting_approval','paused','needs_reconciliation','failed','cancelling','cancelled','succeeded')),
        current_stage TEXT,
        source_type TEXT,
        source_id TEXT,
        source_revision INTEGER,
        settings_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(settings_json)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_video_projects_status_updated ON video_projects(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS video_project_stages (
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        stage_key TEXT NOT NULL CHECK(length(stage_key) > 0),
        stage_revision INTEGER NOT NULL CHECK(stage_revision > 0),
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN
          ('pending','queued','running','awaiting_approval','approved','succeeded','failed','stale','paused','cancelled')),
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        checkpoint_ref TEXT,
        checkpoint_hash TEXT,
        attempt INTEGER NOT NULL DEFAULT 0 CHECK(attempt >= 0),
        error_code TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, stage_key, stage_revision)
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_stages_project_status ON video_project_stages(project_id, status);

      CREATE TABLE IF NOT EXISTS video_project_artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        stage_key TEXT NOT NULL CHECK(length(stage_key) > 0),
        type TEXT NOT NULL CHECK(length(type) > 0),
        artifact_revision INTEGER NOT NULL DEFAULT 1 CHECK(artifact_revision > 0),
        relative_path TEXT NOT NULL CHECK(length(relative_path) > 0),
        sha256 TEXT NOT NULL,
        mime TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0 CHECK(size_bytes >= 0),
        metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        UNIQUE(project_id, type, artifact_revision, relative_path)
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_artifacts_project ON video_project_artifacts(project_id, stage_key, artifact_revision DESC);

      CREATE TABLE IF NOT EXISTS video_project_approvals (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        stage_key TEXT NOT NULL CHECK(length(stage_key) > 0),
        stage_revision INTEGER NOT NULL CHECK(stage_revision > 0),
        decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
        actor TEXT NOT NULL CHECK(length(actor) > 0),
        artifact_hash TEXT NOT NULL CHECK(length(artifact_hash) > 0),
        budget_hash TEXT NOT NULL CHECK(length(budget_hash) > 0),
        comment TEXT NOT NULL DEFAULT '',
        approved_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_approvals_project ON video_project_approvals(project_id, stage_key, stage_revision, approved_at DESC);
      CREATE TRIGGER IF NOT EXISTS video_project_approvals_no_update
      BEFORE UPDATE ON video_project_approvals
      BEGIN
        SELECT RAISE(ABORT, 'video_project_approvals_append_only');
      END;

      CREATE TABLE IF NOT EXISTS video_project_events (
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL CHECK(seq > 0),
        run_id TEXT,
        event_type TEXT NOT NULL CHECK(length(event_type) > 0),
        payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, seq)
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_events_project_seq ON video_project_events(project_id, seq);

      CREATE TABLE IF NOT EXISTS video_project_costs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        operation_id TEXT NOT NULL UNIQUE CHECK(length(operation_id) > 0),
        provider TEXT NOT NULL CHECK(length(provider) > 0),
        currency TEXT NOT NULL CHECK(length(currency) > 0),
        estimated_minor INTEGER NOT NULL CHECK(estimated_minor >= 0),
        reserved_minor INTEGER NOT NULL DEFAULT 0 CHECK(reserved_minor >= 0),
        actual_minor INTEGER CHECK(actual_minor IS NULL OR actual_minor >= 0),
        status TEXT NOT NULL CHECK(status IN
          ('reserved','submitted','succeeded','failed','unknown','released','reconciled','cancelled')),
        remote_job_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_costs_project_status ON video_project_costs(project_id, status);

      CREATE TABLE IF NOT EXISTS video_engine_configs (
        engine_id TEXT PRIMARY KEY,
        "commit" TEXT NOT NULL CHECK(length("commit") > 0),
        protocol_version INTEGER NOT NULL CHECK(protocol_version > 0),
        install_state TEXT NOT NULL CHECK(install_state IN
          ('missing','staged','installing','installed','incompatible','failed','cancelled')),
        settings_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(settings_json)),
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS video_project_runs (
        run_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        stage_key TEXT NOT NULL CHECK(length(stage_key) > 0),
        stage_revision INTEGER NOT NULL CHECK(stage_revision > 0),
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        lease_owner TEXT,
        lease_expires_at TEXT,
        status TEXT NOT NULL CHECK(status IN ('active','succeeded','failed','cancelled','expired')),
        remote_ref TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK(status != 'active' OR (
          lease_owner IS NOT NULL AND length(lease_owner) > 0
          AND lease_expires_at IS NOT NULL AND length(lease_expires_at) > 0
        ))
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_runs_project_status ON video_project_runs(project_id, status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_video_project_runs_single_active ON video_project_runs(project_id) WHERE status = 'active';
    `,
  },
  {
    version: 23,
    name: 'openmontage-host-api-idempotency',
    sql: `
      CREATE TABLE IF NOT EXISTS video_project_operations (
        scope TEXT NOT NULL CHECK(length(scope) > 0),
        client_request_id TEXT NOT NULL CHECK(length(client_request_id) > 0),
        project_id TEXT REFERENCES video_projects(id) ON DELETE SET NULL,
        request_hash TEXT NOT NULL CHECK(length(request_hash) = 64),
        status_code INTEGER NOT NULL DEFAULT 200 CHECK(status_code BETWEEN 200 AND 599),
        response_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(response_json)),
        created_at TEXT NOT NULL,
        PRIMARY KEY (scope, client_request_id)
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_operations_project ON video_project_operations(project_id, created_at DESC);
    `,
  },
  {
    version: 24,
    name: 'openmontage-delivery-and-asset-provenance',
    sql: `
      ALTER TABLE assets ADD COLUMN content_sha256 TEXT;
      ALTER TABLE assets ADD COLUMN source_type TEXT;
      ALTER TABLE assets ADD COLUMN source_project_id TEXT;
      ALTER TABLE assets ADD COLUMN source_revision INTEGER;
      ALTER TABLE assets ADD COLUMN source_artifact_id TEXT;
      ALTER TABLE assets ADD COLUMN source_deliverable TEXT;
      CREATE INDEX IF NOT EXISTS idx_assets_content_sha256 ON assets(content_sha256) WHERE content_sha256 IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_source_unique
        ON assets(source_type, source_project_id, source_revision, source_deliverable)
        WHERE source_type IS NOT NULL AND source_project_id IS NOT NULL AND deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_assets_source_project
        ON assets(source_type, source_project_id, created_at DESC)
        WHERE source_type IS NOT NULL AND source_project_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS video_project_deliveries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        compose_artifact_id TEXT NOT NULL CHECK(length(compose_artifact_id) > 0),
        compose_revision INTEGER NOT NULL CHECK(compose_revision > 0),
        bundle_hash TEXT NOT NULL CHECK(length(bundle_hash) = 64),
        deliverable TEXT NOT NULL CHECK(deliverable IN ('video','subtitles','cover','project_zip')),
        format TEXT NOT NULL CHECK(length(format) > 0),
        file_name TEXT NOT NULL CHECK(length(file_name) > 0),
        relative_path TEXT NOT NULL CHECK(length(relative_path) > 0),
        mime_type TEXT NOT NULL CHECK(length(mime_type) > 0),
        size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
        sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
        metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, compose_artifact_id, bundle_hash, deliverable)
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_deliveries_project ON video_project_deliveries(project_id, created_at DESC);
    `,
  },
  {
    version: 25,
    name: 'openmontage-unified-project-import',
    sql: `
      CREATE TABLE IF NOT EXISTS video_project_import_snapshots (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_imports (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);
    `,
  },
  {
    version: 26,
    name: 'openmontage-gzh-video-import-extraction',
    sql: `
      CREATE TABLE IF NOT EXISTS video_project_gzh_imports (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        source_project_id TEXT NOT NULL CHECK(length(source_project_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        research_sources_json TEXT NOT NULL CHECK(json_valid(research_sources_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_gzh_imports_source
        ON video_project_gzh_imports(source_project_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_gzh_imports_immutable
      BEFORE UPDATE OF source_project_id, source_revision, extraction_json, research_sources_json
      ON video_project_gzh_imports
      BEGIN
        SELECT RAISE(ABORT, 'video_project_gzh_imports_immutable');
      END;
    `,
  },
  {
    version: 27,
    name: 'openmontage-comic-video-import-extraction',
    sql: `
      CREATE TABLE IF NOT EXISTS video_project_comic_imports (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        source_project_id TEXT NOT NULL CHECK(length(source_project_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_comic_imports_source
        ON video_project_comic_imports(source_project_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_comic_imports_immutable
      BEFORE UPDATE OF source_project_id, source_revision, extraction_json
      ON video_project_comic_imports
      BEGIN
        SELECT RAISE(ABORT, 'video_project_comic_imports_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_comic_motions (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 28,
    name: 'openmontage-storybook-video-import-extraction',
    sql: `
      CREATE TABLE IF NOT EXISTS video_project_storybook_imports (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        source_project_id TEXT NOT NULL CHECK(length(source_project_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_storybook_imports_source
        ON video_project_storybook_imports(source_project_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_storybook_imports_immutable
      BEFORE UPDATE OF source_project_id, source_revision, extraction_json
      ON video_project_storybook_imports
      BEGIN
        SELECT RAISE(ABORT, 'video_project_storybook_imports_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_storybook_motions (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 29,
    name: 'openmontage-hotspot-video-import-extraction',
    sql: `
      CREATE TABLE IF NOT EXISTS video_project_hotspot_imports (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        source_topic_id TEXT NOT NULL CHECK(length(source_topic_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        source_origin TEXT NOT NULL CHECK(source_origin IN ('favorite','cache')),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        research_sources_json TEXT NOT NULL CHECK(json_valid(research_sources_json)),
        approved_at TEXT,
        approval_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_hotspot_imports_source
        ON video_project_hotspot_imports(source_topic_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_hotspot_imports_immutable
      BEFORE UPDATE OF source_topic_id, source_revision, source_origin, extraction_json, research_sources_json
      ON video_project_hotspot_imports
      BEGIN
        SELECT RAISE(ABORT, 'video_project_hotspot_imports_immutable');
      END;

      CREATE TRIGGER IF NOT EXISTS video_project_hotspot_imports_approval_immutable
      BEFORE UPDATE ON video_project_hotspot_imports
      WHEN OLD.approved_at IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'video_project_hotspot_imports_approval_immutable');
      END;
    `,
  },
  {
    version: 30,
    name: 'openmontage-github-promo-import-render',
    sql: `
      CREATE TABLE IF NOT EXISTS video_project_github_promos (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        source_repo TEXT NOT NULL CHECK(length(source_repo) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_github_promos_source
        ON video_project_github_promos(source_repo, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_github_promos_immutable
      BEFORE UPDATE OF source_repo, source_revision, extraction_json
      ON video_project_github_promos
      BEGIN
        SELECT RAISE(ABORT, 'video_project_github_promos_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_github_promo_renders (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 31,
    name: 'openmontage-reference-video-analysis',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE video_project_import_snapshots_new (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      INSERT INTO video_project_import_snapshots_new (
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      )
      SELECT
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      FROM video_project_import_snapshots;

      CREATE TABLE video_project_imports_new (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots_new(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      INSERT INTO video_project_imports_new (
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      )
      SELECT
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      FROM video_project_imports;

      DROP TABLE video_project_imports;
      DROP TABLE video_project_import_snapshots;
      ALTER TABLE video_project_import_snapshots_new RENAME TO video_project_import_snapshots;
      ALTER TABLE video_project_imports_new RENAME TO video_project_imports;

      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);

      CREATE TABLE IF NOT EXISTS video_project_reference_analyses (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        source_key TEXT NOT NULL CHECK(length(source_key) > 0),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_reference_analyses_source
        ON video_project_reference_analyses(source_key, source_hash);

      CREATE TRIGGER IF NOT EXISTS video_project_reference_analyses_immutable
      BEFORE UPDATE OF source_key, source_hash, extraction_json
      ON video_project_reference_analyses
      BEGIN
        SELECT RAISE(ABORT, 'video_project_reference_analyses_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_reference_previews (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 32,
    name: 'openmontage-screen-demo-import-render',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE video_project_import_snapshots_new (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      INSERT INTO video_project_import_snapshots_new (
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      )
      SELECT
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      FROM video_project_import_snapshots;

      CREATE TABLE video_project_imports_new (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots_new(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      INSERT INTO video_project_imports_new (
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      )
      SELECT
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      FROM video_project_imports;

      DROP TABLE video_project_imports;
      DROP TABLE video_project_import_snapshots;
      ALTER TABLE video_project_import_snapshots_new RENAME TO video_project_import_snapshots;
      ALTER TABLE video_project_imports_new RENAME TO video_project_imports;

      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);

      CREATE TABLE IF NOT EXISTS video_project_screen_demos (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        source_key TEXT NOT NULL CHECK(length(source_key) > 0),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_screen_demos_source
        ON video_project_screen_demos(source_key, source_hash);

      CREATE TRIGGER IF NOT EXISTS video_project_screen_demos_immutable
      BEFORE UPDATE OF source_key, source_hash, extraction_json
      ON video_project_screen_demos
      BEGIN
        SELECT RAISE(ABORT, 'video_project_screen_demos_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_screen_demo_renders (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 33,
    name: 'openmontage-animation-import-render',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE video_project_import_snapshots_new (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      INSERT INTO video_project_import_snapshots_new (
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      )
      SELECT
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      FROM video_project_import_snapshots;

      CREATE TABLE video_project_imports_new (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots_new(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      INSERT INTO video_project_imports_new (
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      )
      SELECT
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      FROM video_project_imports;

      DROP TABLE video_project_imports;
      DROP TABLE video_project_import_snapshots;
      ALTER TABLE video_project_import_snapshots_new RENAME TO video_project_import_snapshots;
      ALTER TABLE video_project_imports_new RENAME TO video_project_imports;

      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);

      CREATE TABLE IF NOT EXISTS video_project_animations (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        pipeline TEXT NOT NULL CHECK(pipeline IN ('animation','character-animation')),
        source_key TEXT NOT NULL CHECK(length(source_key) > 0),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_animations_source
        ON video_project_animations(source_key, source_hash);

      CREATE TRIGGER IF NOT EXISTS video_project_animations_immutable
      BEFORE UPDATE OF pipeline, source_key, source_hash, extraction_json
      ON video_project_animations
      BEGIN
        SELECT RAISE(ABORT, 'video_project_animations_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_animation_renders (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 34,
    name: 'openmontage-media-pipeline-import-render',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE video_project_import_snapshots_new (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      INSERT INTO video_project_import_snapshots_new (
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      )
      SELECT
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      FROM video_project_import_snapshots;

      CREATE TABLE video_project_imports_new (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots_new(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      INSERT INTO video_project_imports_new (
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      )
      SELECT
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      FROM video_project_imports;

      DROP TABLE video_project_imports;
      DROP TABLE video_project_import_snapshots;
      ALTER TABLE video_project_import_snapshots_new RENAME TO video_project_import_snapshots;
      ALTER TABLE video_project_imports_new RENAME TO video_project_imports;

      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);

      CREATE TABLE IF NOT EXISTS video_project_media_pipelines (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        pipeline TEXT NOT NULL CHECK(pipeline IN ('cinematic','hybrid','documentary-montage')),
        source_key TEXT NOT NULL CHECK(length(source_key) > 0),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_media_pipelines_source
        ON video_project_media_pipelines(source_key, source_hash);

      CREATE TRIGGER IF NOT EXISTS video_project_media_pipelines_immutable
      BEFORE UPDATE OF pipeline, source_key, source_hash, extraction_json
      ON video_project_media_pipelines
      BEGIN
        SELECT RAISE(ABORT, 'video_project_media_pipelines_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_media_pipeline_renders (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 35,
    name: 'openmontage-clip-pipeline-import-render',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE video_project_import_snapshots_new (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline','clip_pipeline')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      INSERT INTO video_project_import_snapshots_new (
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      )
      SELECT
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      FROM video_project_import_snapshots;

      CREATE TABLE video_project_imports_new (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots_new(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline','clip_pipeline')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      INSERT INTO video_project_imports_new (
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      )
      SELECT
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      FROM video_project_imports;

      DROP TABLE video_project_imports;
      DROP TABLE video_project_import_snapshots;
      ALTER TABLE video_project_import_snapshots_new RENAME TO video_project_import_snapshots;
      ALTER TABLE video_project_imports_new RENAME TO video_project_imports;

      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);

      CREATE TABLE IF NOT EXISTS video_project_clip_pipelines (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        pipeline TEXT NOT NULL CHECK(pipeline IN ('clip-factory','podcast-repurpose')),
        source_key TEXT NOT NULL CHECK(length(source_key) > 0),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_clip_pipelines_source
        ON video_project_clip_pipelines(source_key, source_hash);

      CREATE TRIGGER IF NOT EXISTS video_project_clip_pipelines_immutable
      BEFORE UPDATE OF pipeline, source_key, source_hash, extraction_json
      ON video_project_clip_pipelines
      BEGIN
        SELECT RAISE(ABORT, 'video_project_clip_pipelines_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_clip_pipeline_renders (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 36,
    name: 'openmontage-spokesperson-pipeline-import-render',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE video_project_import_snapshots_new (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline','clip_pipeline','spokesperson_pipeline')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      INSERT INTO video_project_import_snapshots_new (
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      )
      SELECT
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      FROM video_project_import_snapshots;

      CREATE TABLE video_project_imports_new (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots_new(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline','clip_pipeline','spokesperson_pipeline')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      INSERT INTO video_project_imports_new (
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      )
      SELECT
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      FROM video_project_imports;

      DROP TABLE video_project_imports;
      DROP TABLE video_project_import_snapshots;
      ALTER TABLE video_project_import_snapshots_new RENAME TO video_project_import_snapshots;
      ALTER TABLE video_project_imports_new RENAME TO video_project_imports;

      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);

      CREATE TABLE IF NOT EXISTS video_project_spokesperson_pipelines (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        pipeline TEXT NOT NULL CHECK(pipeline IN ('talking-head','avatar-spokesperson')),
        source_key TEXT NOT NULL CHECK(length(source_key) > 0),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_spokesperson_pipelines_source
        ON video_project_spokesperson_pipelines(source_key, source_hash);

      CREATE TRIGGER IF NOT EXISTS video_project_spokesperson_pipelines_immutable
      BEFORE UPDATE OF pipeline, source_key, source_hash, extraction_json
      ON video_project_spokesperson_pipelines
      BEGIN
        SELECT RAISE(ABORT, 'video_project_spokesperson_pipelines_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_spokesperson_renders (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 37,
    name: 'openmontage-localization-dub-pipeline-import-render',
    foreignKeysOff: true,
    sql: `
      CREATE TABLE video_project_import_snapshots_new (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline','clip_pipeline','spokesperson_pipeline','localization_dub')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash) = 64),
        title TEXT NOT NULL CHECK(length(title) > 0),
        text_json TEXT NOT NULL CHECK(json_valid(text_json)),
        assets_json TEXT NOT NULL CHECK(json_valid(assets_json)),
        license_json TEXT NOT NULL CHECK(json_valid(license_json)),
        source_status TEXT NOT NULL DEFAULT 'available' CHECK(source_status IN ('available','deleted')),
        captured_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, source_revision, snapshot_hash)
      );
      INSERT INTO video_project_import_snapshots_new (
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      )
      SELECT
        id, source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json,
        source_status, captured_at, created_at, updated_at
      FROM video_project_import_snapshots;

      CREATE TABLE video_project_imports_new (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        snapshot_id TEXT NOT NULL REFERENCES video_project_import_snapshots_new(id),
        source_type TEXT NOT NULL CHECK(source_type IN ('gzh','comic','storybook','hotspot','github','reference','screen_demo','animation','media_pipeline','clip_pipeline','spokesperson_pipeline','localization_dub')),
        source_id TEXT NOT NULL CHECK(length(source_id) > 0),
        source_revision INTEGER NOT NULL CHECK(source_revision >= 0),
        retention_policy TEXT NOT NULL CHECK(retention_policy IN ('retain_snapshot','require_source')),
        import_version INTEGER NOT NULL CHECK(import_version > 0),
        created_at TEXT NOT NULL,
        UNIQUE(source_type, source_id, import_version)
      );
      INSERT INTO video_project_imports_new (
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      )
      SELECT
        project_id, snapshot_id, source_type, source_id, source_revision, retention_policy, import_version, created_at
      FROM video_project_imports;

      DROP TABLE video_project_imports;
      DROP TABLE video_project_import_snapshots;
      ALTER TABLE video_project_import_snapshots_new RENAME TO video_project_import_snapshots;
      ALTER TABLE video_project_imports_new RENAME TO video_project_imports;

      CREATE INDEX IF NOT EXISTS idx_video_project_import_snapshots_source
        ON video_project_import_snapshots(source_type, source_id, source_revision);

      CREATE TRIGGER IF NOT EXISTS video_project_import_snapshots_immutable
      BEFORE UPDATE OF source_type, source_id, source_revision, snapshot_hash, title, text_json, assets_json, license_json, captured_at
      ON video_project_import_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'video_project_import_snapshots_immutable');
      END;

      CREATE INDEX IF NOT EXISTS idx_video_project_imports_source
        ON video_project_imports(source_type, source_id, source_revision, import_version DESC);

      CREATE TABLE IF NOT EXISTS video_project_localization_dubs (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        pipeline TEXT NOT NULL CHECK(pipeline IN ('localization-dub')),
        source_key TEXT NOT NULL CHECK(length(source_key) > 0),
        source_hash TEXT NOT NULL CHECK(length(source_hash) = 64),
        extraction_json TEXT NOT NULL CHECK(json_valid(extraction_json)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_project_localization_dubs_source
        ON video_project_localization_dubs(source_key, source_hash);

      CREATE TRIGGER IF NOT EXISTS video_project_localization_dubs_immutable
      BEFORE UPDATE OF pipeline, source_key, source_hash, extraction_json
      ON video_project_localization_dubs
      BEGIN
        SELECT RAISE(ABORT, 'video_project_localization_dubs_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_localization_dub_renders (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        output_json TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 38,
    name: 'openmontage-library-series-assets-templates',
    sql: `
      CREATE TABLE IF NOT EXISTS video_library_series (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK(length(name) > 0),
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS video_library_assets (
        id TEXT PRIMARY KEY,
        current_version INTEGER NOT NULL CHECK(current_version >= 1),
        kind TEXT NOT NULL CHECK(kind IN ('character','voice','style')),
        name TEXT NOT NULL CHECK(length(name) > 0),
        description TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL CHECK(length(source) > 0),
        license TEXT NOT NULL CHECK(length(license) > 0),
        license_url TEXT,
        attribution TEXT NOT NULL DEFAULT '',
        authorized INTEGER NOT NULL CHECK(authorized = 1),
        payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
        content_hash TEXT NOT NULL CHECK(length(content_hash) = 64),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS video_library_asset_versions (
        asset_id TEXT NOT NULL REFERENCES video_library_assets(id) ON DELETE CASCADE,
        version INTEGER NOT NULL CHECK(version >= 1),
        kind TEXT NOT NULL CHECK(kind IN ('character','voice','style')),
        name TEXT NOT NULL CHECK(length(name) > 0),
        description TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL CHECK(length(source) > 0),
        license TEXT NOT NULL CHECK(length(license) > 0),
        license_url TEXT,
        attribution TEXT NOT NULL DEFAULT '',
        authorized INTEGER NOT NULL CHECK(authorized = 1),
        payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
        content_hash TEXT NOT NULL CHECK(length(content_hash) = 64),
        created_at TEXT NOT NULL,
        PRIMARY KEY (asset_id, version)
      );

      CREATE TRIGGER IF NOT EXISTS video_library_asset_versions_immutable
      BEFORE UPDATE OF kind, name, description, source, license, license_url, attribution, authorized, payload_json, content_hash
      ON video_library_asset_versions
      BEGIN
        SELECT RAISE(ABORT, 'video_library_asset_versions_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_library_templates (
        id TEXT PRIMARY KEY,
        current_version INTEGER NOT NULL CHECK(current_version >= 1),
        name TEXT NOT NULL CHECK(length(name) > 0),
        pipeline TEXT NOT NULL CHECK(length(pipeline) > 0),
        description TEXT NOT NULL DEFAULT '',
        settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
        cost_policy TEXT NOT NULL CHECK(cost_policy IN ('no_paid_calls','paid_approval_required')),
        content_hash TEXT NOT NULL CHECK(length(content_hash) = 64),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS video_library_template_versions (
        template_id TEXT NOT NULL REFERENCES video_library_templates(id) ON DELETE CASCADE,
        version INTEGER NOT NULL CHECK(version >= 1),
        name TEXT NOT NULL CHECK(length(name) > 0),
        pipeline TEXT NOT NULL CHECK(length(pipeline) > 0),
        description TEXT NOT NULL DEFAULT '',
        settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
        cost_policy TEXT NOT NULL CHECK(cost_policy IN ('no_paid_calls','paid_approval_required')),
        content_hash TEXT NOT NULL CHECK(length(content_hash) = 64),
        created_at TEXT NOT NULL,
        PRIMARY KEY (template_id, version)
      );

      CREATE TRIGGER IF NOT EXISTS video_library_template_versions_immutable
      BEFORE UPDATE OF name, pipeline, description, settings_json, cost_policy, content_hash
      ON video_library_template_versions
      BEGIN
        SELECT RAISE(ABORT, 'video_library_template_versions_immutable');
      END;

      CREATE TABLE IF NOT EXISTS video_project_library_bindings (
        project_id TEXT PRIMARY KEY REFERENCES video_projects(id) ON DELETE CASCADE,
        series_id TEXT,
        template_id TEXT,
        template_version INTEGER,
        binding_json TEXT NOT NULL CHECK(json_valid(binding_json)),
        binding_hash TEXT NOT NULL CHECK(length(binding_hash) = 64),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_video_project_library_bindings_series
        ON video_project_library_bindings(series_id);
      CREATE INDEX IF NOT EXISTS idx_video_project_library_bindings_template
        ON video_project_library_bindings(template_id, template_version);

      CREATE TRIGGER IF NOT EXISTS video_project_library_bindings_immutable
      BEFORE UPDATE OF binding_json, binding_hash
      ON video_project_library_bindings
      BEGIN
        SELECT RAISE(ABORT, 'video_project_library_bindings_immutable');
      END;
    `,
  },
  {
    version: 39,
    name: 'openmontage-batch-production-render-outputs',
    sql: `
      CREATE TABLE IF NOT EXISTS video_production_batches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('draft', 'running', 'awaiting_approval', 'completed', 'cancelled')),
        concurrency_limit INTEGER NOT NULL CHECK(concurrency_limit BETWEEN 1 AND 8),
        budget_currency TEXT NOT NULL CHECK(length(budget_currency) = 3),
        budget_cap_minor INTEGER NOT NULL CHECK(budget_cap_minor >= 0),
        require_paid_approval INTEGER NOT NULL CHECK(require_paid_approval IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS video_production_batch_items (
        batch_id TEXT NOT NULL REFERENCES video_production_batches(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK(position >= 0),
        status TEXT NOT NULL CHECK(status IN ('pending', 'queued', 'running', 'awaiting_approval', 'blocked', 'succeeded', 'failed', 'cancelled')),
        budget_currency TEXT NOT NULL CHECK(length(budget_currency) = 3),
        budget_cap_minor INTEGER NOT NULL CHECK(budget_cap_minor >= 0),
        task_id TEXT,
        request_id TEXT,
        stage_key TEXT,
        stage_revision INTEGER CHECK(stage_revision IS NULL OR stage_revision > 0),
        step INTEGER NOT NULL DEFAULT 0 CHECK(step >= 0),
        started_at TEXT,
        finished_at TEXT,
        error_code TEXT,
        error_message TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (batch_id, project_id),
        UNIQUE (batch_id, position)
      );

      CREATE INDEX IF NOT EXISTS idx_video_production_batch_items_project
        ON video_production_batch_items(project_id);
      CREATE INDEX IF NOT EXISTS idx_video_production_batch_items_task
        ON video_production_batch_items(task_id);

      CREATE TABLE IF NOT EXISTS video_project_render_outputs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('preview', 'aspect')),
        runtime TEXT NOT NULL,
        aspect TEXT NOT NULL,
        label TEXT NOT NULL,
        width INTEGER NOT NULL CHECK(width > 0),
        height INTEGER NOT NULL CHECK(height > 0),
        duration_seconds REAL NOT NULL CHECK(duration_seconds >= 0),
        mime_type TEXT NOT NULL,
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
        sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
        source_sha256 TEXT NOT NULL CHECK(length(source_sha256) = 64),
        created_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_video_project_render_outputs_unique
        ON video_project_render_outputs(project_id, kind, runtime, aspect, source_sha256);
      CREATE INDEX IF NOT EXISTS idx_video_project_render_outputs_project
        ON video_project_render_outputs(project_id, created_at);
    `,
  },
]

export const latestSchemaVersion = migrations.at(-1)?.version ?? 0

export function getSchemaVersion(db: Database.Database) {
  return db.pragma('user_version', { simple: true }) as number
}

export function migrateDatabase(db: Database.Database, targetVersion: number = latestSchemaVersion) {
  if (!Number.isInteger(targetVersion) || targetVersion < 0 || targetVersion > latestSchemaVersion) {
    throw new Error(`Invalid target schema version ${targetVersion}`)
  }
  let currentVersion = getSchemaVersion(db)
  if (currentVersion > latestSchemaVersion) {
    throw new Error(`Database schema ${currentVersion} is newer than supported schema ${latestSchemaVersion}`)
  }

  // v0.3.13 shipped comic-studio-v1 at schema version 9 without storybook tables.
  // When upgrading a v0.3.13 database (user_version = 9, no `storybooks` table),
  // rewind the effective version to 8 so migrations v9..v12 create all storybook
  // tables cleanly and v13 (CREATE TABLE IF NOT EXISTS comic_*) preserves existing comic data.
  if (currentVersion === 9) {
    const hasStorybooks = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'storybooks'").get()
    if (!hasStorybooks) {
      currentVersion = 8
    }
  }

  for (const migration of migrations) {
    if (migration.version <= currentVersion || migration.version > targetVersion) continue
    if (migration.foreignKeysOff) db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        if (migration.sql) db.exec(migration.sql)
        migration.apply?.(db)
        if (migration.foreignKeysOff) {
          const violations = db.pragma('foreign_key_check') as unknown[]
          if (violations.length > 0) throw new Error(`Migration v${migration.version} foreign key check failed`)
        }
        db.pragma(`user_version = ${migration.version}`)
      })()
    } finally {
      if (migration.foreignKeysOff) db.pragma('foreign_keys = ON')
    }
  }
}
