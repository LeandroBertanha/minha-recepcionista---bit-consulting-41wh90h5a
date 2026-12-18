migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const organizations = app.findCollectionByNameOrId('organizations')
    const agents = app.findCollectionByNameOrId('ai_agents')
    const relation = (name, collection, required, cascadeDelete) => ({
      name,
      type: 'relation',
      collectionId: collection.id,
      maxSelect: 1,
      required,
      cascadeDelete,
    })
    const access = new Collection({
      name: 'indicator_access',
      type: 'base',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        relation('user_id', users, true, true),
        relation('organization_id', organizations, false, false),
        relation('agent_id', agents, false, false),
        { name: 'role', type: 'select', values: ['admin', 'client'], required: true, maxSelect: 1 },
        { name: 'active', type: 'bool' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: ['CREATE UNIQUE INDEX idx_indicator_access_user ON indicator_access (user_id)'],
    })
    app.save(access)

    const accounts = app.findRecordsByFilter('users', 'email = {:email}', '', 1, 0, {
      email: 'leandro.bertanha@lbertanha.com',
    })
    if (!accounts.length) return

    const company = app.findRecordsByFilter(
      'organizations',
      'name = {:name} && owner_id = {:owner} && status = "active"',
      '',
      1,
      0,
      { name: 'Bit Consulting', owner: accounts[0].id },
    )
    if (!company.length) return

    const admin = new Record(access)
    admin.set('user_id', accounts[0].id)
    admin.set('role', 'admin')
    admin.set('active', true)
    app.save(admin)
  },
  () => {
    // Mantém os vínculos de acesso caso a aplicação seja revertida.
  },
)
