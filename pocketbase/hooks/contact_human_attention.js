onRecordUpdateRequest((e) => {
  const previous = e.record.original()
  const previousStatus = previous.getString('status')
  const wasWaiting = previousStatus === 'waiting'
  const isPaused = e.record.getBool('agent_paused')
  const status = e.record.getString('status')
  const isAssuming = wasWaiting && isPaused && status === 'in_conversation'

  const attendantId = e.auth && !e.hasSuperuserAuth() ? e.auth.id : ''

  if (isAssuming && attendantId) {
    e.record.set('human_assumed_by', attendantId)
    e.record.set('human_assumed_at', new Date().toISOString())
  } else {
    e.record.set('human_assumed_by', previous.getString('human_assumed_by'))
    e.record.set('human_assumed_at', previous.getString('human_assumed_at'))
  }

  if (previousStatus !== 'resolved' && status === 'resolved' && attendantId) {
    e.record.set('human_resolved_by', attendantId)
    e.record.set('human_resolved_at', new Date().toISOString())
  } else {
    e.record.set('human_resolved_by', previous.getString('human_resolved_by'))
    e.record.set('human_resolved_at', previous.getString('human_resolved_at'))
  }

  if (wasWaiting && previous.getBool('agent_paused') && !isPaused && status === 'waiting') {
    e.record.set('status', 'in_conversation')
  }

  return e.next()
}, 'whatsapp_contacts')
