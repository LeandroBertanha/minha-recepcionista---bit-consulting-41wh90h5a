migrate(
  (app) => {
    try {
      if (app.findCollectionByNameOrId('ai_reply_usage')) return
    } catch (_) {}

    const readAccess =
      "@request.auth.id != '' && organization_id.status = 'active'" +
      ' && @collection.organization_members:usage_member.organization_id ?= organization_id' +
      ' && @collection.organization_members:usage_member.user_id ?= @request.auth.id' +
      " && @collection.organization_members:usage_member.status ?= 'active'" +
      ' && instance_id.user_id = @request.auth.id && instance_id.organization_id = organization_id'

    app.save(
      new Collection({
        name: 'ai_reply_usage',
        type: 'base',
        listRule: readAccess,
        viewRule: readAccess,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          {
            name: 'organization_id',
            type: 'relation',
            required: true,
            collectionId: app.findCollectionByNameOrId('organizations').id,
            cascadeDelete: true,
            maxSelect: 1,
          },
          {
            name: 'instance_id',
            type: 'relation',
            required: true,
            collectionId: app.findCollectionByNameOrId('whatsapp_instances').id,
            cascadeDelete: true,
            maxSelect: 1,
          },
          { name: 'reply_id', type: 'text', required: true, max: 64 },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        ],
        indexes: [
          'CREATE UNIQUE INDEX idx_ai_reply_usage_instance_reply ON ai_reply_usage (instance_id, reply_id)',
          'CREATE INDEX idx_ai_reply_usage_org_created ON ai_reply_usage (organization_id, created)',
        ],
      }),
    )
  },
  () => {
    // Preserva o histórico de consumo se o código da aplicação for revertido.
  },
)
