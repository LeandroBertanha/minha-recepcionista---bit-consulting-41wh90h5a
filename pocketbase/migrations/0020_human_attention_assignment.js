migrate(
  (app) => {
    const contacts = app.findCollectionByNameOrId('whatsapp_contacts')
    if (!contacts.fields.getByName('human_assumed_by')) {
      contacts.fields.add(new TextField({ name: 'human_assumed_by', max: 255 }))
    }
    if (!contacts.fields.getByName('human_assumed_at')) {
      contacts.fields.add(new DateField({ name: 'human_assumed_at' }))
    }
    app.save(contacts)
  },
  () => {
    // Preserva os registros de atendimento em caso de rollback da aplicação.
  },
)
