import { jest } from '@jest/globals'
import {
  StudyReportService,
  answerCollectionFor,
  resolveAnswerKey,
} from '../service/StudyReportService.js'

const study = {
  id: 'study-1',
  answersDocId: 'answer-1',
  testType: 'USER',
  subType: 'USER_UNMODERATED',
  testAdmin: { userDocId: 'owner' },
  studyRoleMap: { owner: 0, manager: 4 },
}

const deleteSentinel = Symbol('delete')

function createService({
  answer = {
    studyId: 'study-1',
    type: 'USER',
    taskAnswers: {
      'participant-1': { userDocId: 'participant-1', submitted: true },
    },
  },
  user = { accessLevel: 1, myAnswers: { 'study-1': true } },
  isSuperAdmin = false,
} = {}) {
  const answerRepository = {
    get: jest.fn(async () => answer),
    update: jest.fn(async () => undefined),
  }
  const userRepository = {
    isSuperAdmin: jest.fn(async () => isSuperAdmin),
    get: jest.fn(async (id) => (id === 'participant-1' ? user : null)),
    update: jest.fn(async () => undefined),
  }
  const studyRepository = {
    get: jest.fn(async () => study),
    findByAnswersDocId: jest.fn(async () => study),
  }
  const auditTrailRepository = { create: jest.fn(async () => 'event-1') }
  const service = new StudyReportService({
    userRepository,
    answerRepository,
    studyRepository,
    FieldValue: { delete: () => deleteSentinel },
    auditTrailRepository,
  })
  return {
    service,
    answerRepository,
    userRepository,
    studyRepository,
    auditTrailRepository,
  }
}

describe('answerCollectionFor', () => {
  it('maps study types to the answers map field', () => {
    expect(answerCollectionFor('USER')).toBe('taskAnswers')
    expect(answerCollectionFor('CARD_SORTING')).toBe('cardSortingAnswers')
    expect(answerCollectionFor('HEURISTIC')).toBe('heuristicAnswers')
    expect(answerCollectionFor('heuristics')).toBe('heuristicAnswers')
  })
})

describe('resolveAnswerKey', () => {
  it('prefers the map key and falls back to a matching userDocId', () => {
    expect(
      resolveAnswerKey({ 'user-1': { userDocId: 'user-1' } }, 'user-1'),
    ).toBe('user-1')
    expect(resolveAnswerKey({ Ev1: { userDocId: 'anon-1' } }, 'anon-1')).toBe(
      'Ev1',
    )
    expect(resolveAnswerKey({ Ev1: { submitted: true } }, 'Ev1')).toBe('Ev1')
  })
})

describe('StudyReportService', () => {
  const input = {
    answersDocId: 'answer-1',
    userDocId: 'participant-1',
    studyId: 'study-1',
  }

  it('removes the participant answer and myAnswers reference', async () => {
    const { service, answerRepository, userRepository } = createService()

    await expect(service.remove({ uid: 'owner', input })).resolves.toEqual({
      success: true,
      answersDocId: 'answer-1',
      userDocId: 'participant-1',
      answerKey: 'participant-1',
    })

    expect(answerRepository.update).toHaveBeenCalledWith('answer-1', {
      'taskAnswers.participant-1': deleteSentinel,
    })
    expect(userRepository.update).toHaveBeenCalledWith('participant-1', {
      'myAnswers.study-1': deleteSentinel,
    })
  })

  it('removes an Ev-prefixed anonymous unmoderated answer by userDocId', async () => {
    const { service, answerRepository, userRepository } = createService({
      answer: {
        studyId: 'study-1',
        type: 'USER',
        taskAnswers: { Ev1: { userDocId: 'anon-1', submitted: true } },
      },
    })

    await service.remove({
      uid: 'owner',
      input: { ...input, userDocId: 'anon-1' },
    })

    expect(answerRepository.update).toHaveBeenCalledWith('answer-1', {
      'taskAnswers.Ev1': deleteSentinel,
    })
    expect(userRepository.update).not.toHaveBeenCalled()
  })

  it('skips myAnswers when the participant has no user document', async () => {
    const { service, userRepository } = createService()
    userRepository.get.mockResolvedValue(null)

    await service.remove({ uid: 'owner', input })
    expect(userRepository.update).not.toHaveBeenCalled()
  })

  it('hides an existing report', async () => {
    const { service, answerRepository } = createService()

    await expect(
      service.setHidden({ uid: 'owner', input: { ...input, hidden: true } }),
    ).resolves.toEqual({
      success: true,
      hidden: true,
      answersDocId: 'answer-1',
      userDocId: 'participant-1',
    })

    expect(answerRepository.update).toHaveBeenCalledWith('answer-1', {
      'taskAnswers.participant-1.hidden': true,
    })
  })

  it('rejects hiding a report that does not exist', async () => {
    const { service } = createService({
      answer: { studyId: 'study-1', type: 'USER', taskAnswers: {} },
    })

    await expect(
      service.setHidden({ uid: 'owner', input: { ...input, hidden: true } }),
    ).rejects.toMatchObject({ code: 'not-found' })
  })

  it('rejects a caller without study access', async () => {
    const { service, answerRepository } = createService()

    await expect(
      service.remove({ uid: 'stranger', input }),
    ).rejects.toMatchObject({ code: 'permission-denied' })
    expect(answerRepository.update).not.toHaveBeenCalled()
  })

  it('allows a manager to remove a report', async () => {
    const { service, answerRepository } = createService()

    await service.remove({ uid: 'manager', input })
    expect(answerRepository.update).toHaveBeenCalled()
  })

  it('rejects a studyId that does not match the answers document', async () => {
    const { service, studyRepository } = createService()
    studyRepository.get.mockResolvedValue({
      ...study,
      id: 'other-study',
      answersDocId: 'other-answers',
    })

    await expect(
      service.remove({
        uid: 'owner',
        input: { ...input, studyId: 'other-study' },
      }),
    ).rejects.toMatchObject({ code: 'invalid-argument' })
  })
})

describe('StudyReportService.setTaskCompletion', () => {
  const input = {
    answersDocId: 'answer-1',
    userDocId: 'participant-1',
    studyId: 'study-1',
    taskKey: '0',
    completed: false,
  }
  const answerWith = (task) => ({
    studyId: 'study-1',
    type: 'USER',
    taskAnswers: {
      'participant-1': { fullName: 'Ana', tasks: { 0: task } },
    },
  })
  const path = 'taskAnswers.participant-1.tasks.0'

  it('changes the outcome, keeps the original and records it', async () => {
    const { service, answerRepository, auditTrailRepository } = createService({
      answer: answerWith({ completed: true, attempted: true }),
    })

    const result = await service.setTaskCompletion({ uid: 'owner', input })

    const completionEdit = {
      original: true,
      editedBy: 'owner',
      editedAt: expect.any(Number),
    }
    expect(result).toEqual({
      answerKey: 'participant-1',
      completed: false,
      completionEdit,
    })
    expect(answerRepository.update).toHaveBeenCalledWith('answer-1', {
      [`${path}.completed`]: false,
      [`${path}.attempted`]: true,
      [`${path}.completionEdit`]: completionEdit,
    })
    expect(auditTrailRepository.create).toHaveBeenCalledWith(
      'study-1',
      expect.objectContaining({
        action: 'answer.taskCompletionChanged',
        actorId: 'owner',
        targetLabel: 'Ana',
        details: { taskKey: '0', taskName: '', before: true, after: false },
      }),
    )
  })

  it('removes the mark when the original answer is restored', async () => {
    const { service, answerRepository } = createService({
      answer: answerWith({
        completed: false,
        attempted: true,
        completionEdit: { original: true, editedBy: 'owner', editedAt: 1 },
      }),
    })

    const result = await service.setTaskCompletion({
      uid: 'owner',
      input: { ...input, completed: true },
    })

    expect(result.completionEdit).toBeNull()
    expect(answerRepository.update).toHaveBeenCalledWith(
      'answer-1',
      expect.objectContaining({ [`${path}.completionEdit`]: deleteSentinel }),
    )
  })

  it('keeps the other tasks when they are stored as an array', async () => {
    const other = { completed: true, attempted: true }
    const { service, answerRepository } = createService({
      answer: {
        studyId: 'study-1',
        type: 'USER',
        taskAnswers: {
          'participant-1': {
            tasks: [{ completed: true, taskTime: 5 }, other],
          },
        },
      },
    })

    await service.setTaskCompletion({ uid: 'owner', input })

    expect(answerRepository.update).toHaveBeenCalledWith('answer-1', {
      'taskAnswers.participant-1.tasks': [
        expect.objectContaining({
          completed: false,
          attempted: true,
          taskTime: 5,
        }),
        other,
      ],
    })
  })

  it('does nothing when the outcome is already the requested one', async () => {
    const { service, answerRepository, auditTrailRepository } = createService({
      answer: answerWith({ completed: false, attempted: true }),
    })

    await service.setTaskCompletion({ uid: 'owner', input })

    expect(answerRepository.update).not.toHaveBeenCalled()
    expect(auditTrailRepository.create).not.toHaveBeenCalled()
  })

  it.each([
    ['a manager', 'manager', {}, 'permission-denied'],
    ['the participant', 'participant-1', {}, 'permission-denied'],
    ['an unknown task', 'owner', { taskKey: '7' }, 'not-found'],
  ])('rejects %s', async (_, uid, extra, code) => {
    const { service, answerRepository } = createService({
      answer: answerWith({ completed: true, attempted: true }),
    })

    await expect(
      service.setTaskCompletion({ uid, input: { ...input, ...extra } }),
    ).rejects.toMatchObject({ code })
    expect(answerRepository.update).not.toHaveBeenCalled()
  })

  it('rejects a task the participant has not done', async () => {
    const { service } = createService({
      answer: answerWith({ completed: false, attempted: false }),
    })

    await expect(
      service.setTaskCompletion({
        uid: 'owner',
        input: { ...input, completed: true },
      }),
    ).rejects.toMatchObject({ code: 'failed-precondition' })
  })
})
