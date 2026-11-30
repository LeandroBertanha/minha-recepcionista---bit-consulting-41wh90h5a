onRecordUpdateRequest((e) => {
  const previous = e.record.original()
  const wasWaiting = previous.getString('status') === 'waiting'
  const isPaused = e.record.getBool('agent_paused')
  const status = e.record.getString('status')
  const isAssuming = wasWaiting && isPaused && status === 'in_conversation'

  if (isAssuming && e.auth && !e.hasSuperuserAuth()) {
    e.record.set('human_assumed_by', e.auth.id)
    e.record.set('human_assumed_at', new Date().toISOString())
  } else {
    e.record.set('human_assumed_by', previous.getString('human_assumed_by'))
    e.record.set('human_assumed_at', previous.getString('human_assumed_at'))
  }

  if (wasWaiting && previous.getBool('agent_paused') && !isPaused && status === 'waiting') {
    e.record.set('status', 'in_conversation')
  }

  return e.next()
}, 'whatsapp_contacts')
