migrate(
  (app) => {
    const contacts = app.findCollectionByNameOrId('whatsapp_contacts')
    if (!contacts.fields.getByName('human_resolved_by')) {
      contacts.fields.add(new TextField({ name: 'human_resolved_by', max: 255 }))
    }
    if (!contacts.fields.getByName('human_resolved_at')) {
      contacts.fields.add(new DateField({ name: 'human_resolved_at' }))
    }
    app.save(contacts)
  },
  () => {
    // Preserva o histórico de encerramentos se a aplicação for revertida.
  },
)
