routerAdd(
  'POST',
  '/backend/v1/indicators',
  (e) => {
    const userId = e.auth.id
    const body = e.requestInfo().body || {}
    e.response.header().set('Cache-Control', 'no-store')

    const find = (app, collection, filter, params, sort = 'id', limit = 0) =>
      app.findRecordsByFilter(collection, filter, sort, limit, 0, params)

    const findAccess = (app, id) =>
      find(app, 'indicator_access', 'user_id = {:id}', { id }, 'id', 1)[0]

    const grant = findAccess($app, userId)
    const role = grant
      ? grant.getBool('active')
        ? grant.getString('role')
        : 'blocked'
      : 'operator'

    const companyById = (app, companyId) =>
      typeof companyId === 'string' && companyId
        ? find(
            app,
            'organizations',
            'id = {:id} && status = "active"',
            { id: companyId },
            'id',
            1,
          )[0]
        : undefined

    const listCompanies = () => {
      if (role === 'blocked') return []
      if (role === 'admin') return find($app, 'organizations', 'status = "active"', {}, 'name,id')
      if (role === 'client') {
        const company = companyById($app, grant.getString('organization_id'))
        return company ? [company] : []
      }
      const membershipIds = new Set(
        find($app, 'organization_members', 'user_id = {:userId} && status = "active"', {
          userId,
        }).map((member) => member.getString('organization_id')),
      )
      return [...membershipIds]
        .map((companyId) => companyById($app, companyId))
        .filter(Boolean)
        .sort((a, b) => a.getString('name').localeCompare(b.getString('name')))
    }

    const listReceptionists = (app, companyId, scope, agentId = '') => {
      const ownRecords = scope === 'operator' ? ' && user_id = {:userId}' : ''
      const onlyAgent = agentId ? ' && id = {:agentId}' : ''
      const params = { companyId, userId, agentId }
      const agents = find(
        app,
        'ai_agents',
        'organization_id = {:companyId} && instance_id.organization_id = organization_id' +
          ' && instance_id.user_id = user_id' +
          ownRecords +
          onlyAgent,
        params,
        'name,id',
      )
      // Mantém as sessões legadas visíveis apenas para seus operadores.
      const unassigned =
        scope === 'operator' && !agentId
          ? find(
              app,
              'whatsapp_instances',
              'organization_id = {:companyId} && user_id = {:userId}',
              params,
            )
          : []
      const assigned = new Set(agents.map((agent) => agent.getString('instance_id')))
      return [
        ...agents.map((agent) => ({
          id: agent.id,
          instanceId: agent.getString('instance_id'),
          name: agent.getString('name'),
        })),
        ...unassigned
          .filter((instance) => !assigned.has(instance.id))
          .map((instance) => ({
            id: instance.id,
            instanceId: instance.id,
            name: 'Sessão sem recepcionista',
          })),
      ]
    }

    const receptionistFor = (app, company, agentId) =>
      company &&
      typeof agentId === 'string' &&
      agentId &&
      listReceptionists(app, company.id, 'admin', agentId)[0]

    const allowedReceptionists = (company) => {
      const clientAgentId = role === 'client' ? grant.getString('agent_id') : ''
      if (role === 'client' && !clientAgentId) return []
      return listReceptionists($app, company.id, role, clientAgentId)
    }

    if (body.action === 'context') {
      return e.json(200, {
        role,
        companies: listCompanies()
          .map((company) => ({
            id: company.id,
            name: company.getString('name'),
            receptionists: allowedReceptionists(company).map(({ id, name }) => ({ id, name })),
          }))
          .filter((company) => role !== 'client' || company.receptionists.length > 0),
      })
    }

    if (
      body.action === 'clients-list' ||
      body.action === 'client-save' ||
      body.action === 'client-status'
    ) {
      if (role !== 'admin') return e.json(403, { message: 'Acesso restrito à administração.' })

      if (body.action === 'clients-list') {
        const clients = find($app, 'indicator_access', 'role = "client"', {}, '-created,id')
        return e.json(200, {
          clients: clients.map((client) => {
            const user = $app.findRecordById('users', client.getString('user_id'))
            return {
              id: client.id,
              email: user.getString('email'),
              name: user.getString('name'),
              organizationId: client.getString('organization_id'),
              receptionistId: client.getString('agent_id'),
              active: client.getBool('active'),
            }
          }),
        })
      }

      let result
      $app.runInTransaction((txApp) => {
        const currentAdmin = findAccess(txApp, userId)
        if (
          !currentAdmin ||
          currentAdmin.getString('role') !== 'admin' ||
          !currentAdmin.getBool('active')
        ) {
          result = { status: 403, message: 'Acesso restrito à administração.' }
          return
        }
        if (body.action === 'client-status') {
          if (typeof body.id !== 'string' || typeof body.active !== 'boolean') {
            result = { status: 400, message: 'Selecione um acesso de cliente válido.' }
            return
          }
          const record = find(
            txApp,
            'indicator_access',
            'id = {:id} && role = "client"',
            { id: body.id },
            'id',
            1,
          )[0]
          if (!record) {
            result = { status: 400, message: 'Selecione um acesso de cliente válido.' }
            return
          }
          const company = companyById(txApp, record.getString('organization_id'))
          if (body.active && !receptionistFor(txApp, company, record.getString('agent_id'))) {
            result = {
              status: 409,
              message: 'Vincule uma recepcionista de uma empresa ativa antes de reativar.',
            }
            return
          }
          record.set('active', body.active)
          txApp.save(record)
          result = { status: 200 }
          return
        }

        const company = companyById(txApp, body.organizationId)
        const agent = receptionistFor(txApp, company, body.receptionistId)
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
        if (!agent || !email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          result = {
            status: 400,
            message: 'Informe um e-mail válido e uma recepcionista da empresa selecionada.',
          }
          return
        }

        let user = find(txApp, 'users', 'email = {:email}', { email }, 'id', 1)[0]
        let access = user ? findAccess(txApp, user.id) : null
        if (user) {
          const hasMembership = find(
            txApp,
            'organization_members',
            'user_id = {:id}',
            { id: user.id },
            'id',
            1,
          ).length
          const ownsCompany = find(
            txApp,
            'organizations',
            'owner_id = {:id}',
            { id: user.id },
            'id',
            1,
          ).length
          if (hasMembership || ownsCompany || (access && access.getString('role') !== 'client')) {
            result = {
              status: 409,
              message:
                'Este e-mail pertence a uma conta de operação. Use o e-mail exclusivo do cliente.',
            }
            return
          }
          if (!access && !user.verified()) {
            result = {
              status: 409,
              message: 'A conta existente precisa confirmar o e-mail antes de receber acesso.',
            }
            return
          }
        } else {
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          const password = body.password
          if (
            !name ||
            name.length > 100 ||
            typeof password !== 'string' ||
            password.length < 12 ||
            password.length > 72
          ) {
            result = {
              status: 400,
              message: 'Para criar o login, informe o nome e uma senha de 12 a 72 caracteres.',
            }
            return
          }
          user = new Record(txApp.findCollectionByNameOrId('users'))
          user.setEmail(email)
          user.set('name', name)
          user.setPassword(password)
          txApp.save(user)
        }

        if (!access) access = new Record(txApp.findCollectionByNameOrId('indicator_access'))
        access.set('user_id', user.id)
        access.set('organization_id', company.id)
        access.set('agent_id', agent.id)
        access.set('role', 'client')
        access.set('active', true)
        txApp.save(access)
        result = { status: 200 }
      })
      return e.json(result.status, { message: result.message })
    }

    if (body.action !== 'report')
      return e.json(400, { message: 'Consulta de indicadores inválida.' })
    if (role === 'blocked')
      return e.json(403, { message: 'O acesso aos indicadores está suspenso.' })

    const companies = listCompanies()
    const requestedCompany = body.organizationId || ''
    const requestedAgent = body.receptionistId || ''
    const scopedCompanies = requestedCompany
      ? companies.filter((company) => company.id === requestedCompany)
      : companies
    if (!scopedCompanies.length && (requestedCompany || role === 'client')) {
      return e.json(403, { message: 'Empresa indisponível para este login.' })
    }
    const sessions = scopedCompanies
      .flatMap((company) =>
        allowedReceptionists(company).map((agent) => ({
          ...agent,
          organizationId: company.id,
          organizationName: company.getString('name'),
        })),
      )
      .filter((agent) => !requestedAgent || agent.id === requestedAgent)
    if (!sessions.length && (requestedAgent || role === 'client')) {
      return e.json(403, { message: 'Recepcionista indisponível para este login.' })
    }

    const { start, end, days } = body
    const dayMs = 86400000
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < -62135596800000 ||
      end > 253402300799999 ||
      start > end ||
      !Array.isArray(days) ||
      !days.length ||
      days[0] !== start ||
      days.some(
        (day, i) =>
          !Number.isSafeInteger(day) ||
          day > end ||
          (i > 0 && (day - days[i - 1] < dayMs * 0.8 || day - days[i - 1] > dayMs * 1.3)),
      ) ||
      end - days[days.length - 1] > dayMs * 1.3
    ) {
      return e.json(400, { message: 'O intervalo de datas é inválido.' })
    }

    const dateFilter = (ms) => new Date(ms).toISOString().replace('T', ' ')
    const daily = days.map(() => ({ inbound: 0, outbound: 0 }))
    const totals = {
      inbound: 0,
      outbound: 0,
      conversations: 0,
      answered: 0,
      resolved: 0,
      assumed: 0,
      waiting: 0,
      tokensSpent: 0,
      averageReplySeconds: null,
    }
    let totalReplyMs = 0

    const results = sessions.map((agent) => {
      const params = {
        organizationId: agent.organizationId,
        instanceId: agent.instanceId,
        start: dateFilter(start),
        end: dateFilter(end),
      }
      const events = arrayOf(new DynamicModel({ contact_id: '', direction: '', occurred_at: '' }))
      $app
        .db()
        .newQuery(
          'SELECT m.contact_id, m.direction, coalesce(nullif(m.sent_at, \x27\x27), m.created) AS occurred_at' +
            ' FROM whatsapp_messages m JOIN whatsapp_contacts c ON c.id = m.contact_id' +
            ' AND c.organization_id = m.organization_id AND c.instance_id = m.instance_id' +
            ' WHERE m.organization_id = {:organizationId} AND m.instance_id = {:instanceId}' +
            ' AND ((m.sent_at >= {:start} AND m.sent_at <= {:end})' +
            ' OR (m.sent_at = \x27\x27 AND m.created >= {:start} AND m.created <= {:end}))' +
            ' ORDER BY occurred_at, m.direction, m.id',
        )
        .bind(params)
        .all(events)

      const contacts = new DynamicModel({ waiting: 0, assumed: 0, resolved: 0 })
      $app
        .db()
        .newQuery(
          'SELECT count(CASE WHEN status = \x27waiting\x27 THEN 1 END) AS waiting,' +
            ' count(CASE WHEN human_assumed_at BETWEEN {:start} AND {:end} THEN 1 END) AS assumed,' +
            ' count(CASE WHEN human_resolved_at BETWEEN {:start} AND {:end} THEN 1 END) AS resolved' +
            ' FROM whatsapp_contacts WHERE organization_id = {:organizationId} AND instance_id = {:instanceId}',
        )
        .bind(params)
        .one(contacts)

      let tokensSpent = null
      try {
        const usage = new DynamicModel({ count: 0 })
        $app
          .db()
          .newQuery(
            'SELECT count(*) AS count FROM ai_reply_usage WHERE organization_id = {:organizationId}' +
              ' AND instance_id = {:instanceId} AND created BETWEEN {:start} AND {:end}',
          )
          .bind(params)
          .one(usage)
        tokensSpent = usage.count
      } catch (_) {
        // O consumo indisponível não deve aparecer como zero.
      }

      const conversations = new Map()
      let inbound = 0
      let outbound = 0
      let answered = 0
      let replyMs = 0
      let dayIndex = 0
      for (const event of events) {
        const occurred = Date.parse(event.occurred_at.replace(' ', 'T'))
        if (!Number.isFinite(occurred) || occurred < start || occurred > end) continue
        while (dayIndex + 1 < days.length && occurred >= days[dayIndex + 1]) dayIndex++
        if (event.direction === 'in') {
          inbound++
          daily[dayIndex].inbound++
          if (!conversations.has(event.contact_id)) conversations.set(event.contact_id, occurred)
        } else if (event.direction === 'out') {
          outbound++
          daily[dayIndex].outbound++
          const first = conversations.get(event.contact_id)
          if (first != null) {
            answered++
            replyMs += occurred - first
            conversations.set(event.contact_id, null)
          }
        }
      }

      totals.inbound += inbound
      totals.outbound += outbound
      totals.answered += answered
      totals.conversations += conversations.size
      totals.waiting += contacts.waiting
      totals.assumed += contacts.assumed
      totals.resolved += contacts.resolved
      totals.tokensSpent =
        totals.tokensSpent === null || tokensSpent === null
          ? null
          : totals.tokensSpent + tokensSpent
      totalReplyMs += replyMs

      return {
        id: agent.id,
        name: agent.name,
        organization: agent.organizationName,
        inbound,
        outbound,
        conversations: conversations.size,
        answered,
        waiting: contacts.waiting,
        assumed: contacts.assumed,
        resolved: contacts.resolved,
        tokensSpent,
        averageReplySeconds: answered ? replyMs / answered / 1000 : null,
      }
    })
    totals.averageReplySeconds = totals.answered ? totalReplyMs / totals.answered / 1000 : null
    return e.json(200, { totals, daily, sessions: results })
  },
  $apis.requireAuth('users'),
)
