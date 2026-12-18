cronAdd('crm_status_updates', '*/1 * * * *', () => {
  const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString().replace('T', ' ')

  $app.runInTransaction((txApp) => {
    const inactive = txApp.findRecordsByFilter(
      'whatsapp_contacts',
      "(status = 'in_conversation' || status = '') && last_message_at != '' && last_message_at <= {:date}",
      'last_message_at,id',
      100,
      0,
      { date: fiveMinsAgo },
    )

    for (const contact of inactive) {
      contact.set('status', 'waiting')
      txApp.save(contact)
    }
  })
})
