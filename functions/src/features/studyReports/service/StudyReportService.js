import { fail } from '../../../core/errors.js'
import {
  ROLE,
  assertStudyAccess,
  normalizeStudyType,
} from '../../../shared/auth/index.js'

const ANSWER_COLLECTION = Object.freeze({
  USER: 'taskAnswers',
  CARD_SORTING: 'cardSortingAnswers',
  HEURISTIC: 'heuristicAnswers',
})

/**
 * @param {string} [type]
 * @returns {'taskAnswers'|'cardSortingAnswers'|'heuristicAnswers'}
 */
export function answerCollectionFor(type) {
  const normalized = normalizeStudyType(type)
  return ANSWER_COLLECTION[normalized] || ANSWER_COLLECTION.HEURISTIC
}

/**
 * Answers are stored as a map keyed by participant id. Older anonymous
 * unmoderated entries may use an Ev* key while `userDocId` lives inside
 * the entry (or the other way around).
 *
 * @param {object} answersMap
 * @param {string} userDocId
 * @returns {string|null}
 */
export function resolveAnswerKey(answersMap, userDocId) {
  if (!userDocId) return null
  if (answersMap?.[userDocId]) return userDocId
  const match = Object.entries(answersMap || {}).find(
    ([, entry]) => entry?.userDocId === userDocId,
  )
  return match ? match[0] : userDocId
}

/**
 * Admin/manager report operations on the answers document. Client SDK
 * writes are rejected by Firestore rules because participants may only
 * change their own unsubmitted entry.
 */
export class StudyReportService {
  /**
   * @param {object} deps
   * @param {import('../../../shared/repositories/FirestoreUserRepository.js').FirestoreUserRepository} deps.userRepository
   * @param {import('../../../shared/repositories/FirestoreAnswerRepository.js').FirestoreAnswerRepository} deps.answerRepository
   * @param {import('../../../shared/repositories/FirestoreStudyRepository.js').FirestoreStudyRepository} deps.studyRepository
   * @param {{ delete: Function }} deps.FieldValue
   * @param {{ create: Function }} [deps.auditTrailRepository] Only needed by setTaskCompletion
   */
  constructor({
    userRepository,
    answerRepository,
    studyRepository,
    FieldValue,
    auditTrailRepository,
  }) {
    this.userRepository = userRepository
    this.answerRepository = answerRepository
    this.studyRepository = studyRepository
    this.FieldValue = FieldValue
    this.auditTrailRepository = auditTrailRepository
  }

  /**
   * @param {object} params
   * @param {string} params.uid
   * @param {object} params.input
   * @param {number[]} [params.allowedRoles]
   * @returns {Promise<{
   *   answersDocId: string,
   *   userDocId: string,
   *   answerKey: string,
   *   collectionKey: string,
   *   study: object,
   *   answersMap: object,
   * }>}
   */
  async authorize({ uid, input, allowedRoles = [ROLE.ADMIN, ROLE.MANAGER] }) {
    const {
      answersDocId,
      userDocId,
      studyId = null,
      answerType = null,
    } = input || {}

    const [answerData, isSuperAdmin] = await Promise.all([
      this.answerRepository.get(answersDocId),
      this.userRepository.isSuperAdmin(uid),
    ])

    if (!answerData) fail('not-found', 'Answer document not found')

    const resolvedStudyId = studyId || answerData.studyId || null
    const study = resolvedStudyId
      ? await this.studyRepository.get(resolvedStudyId)
      : await this.studyRepository.findByAnswersDocId(answersDocId)

    if (!study) {
      fail(
        'not-found',
        resolvedStudyId
          ? 'Study not found'
          : 'Study not found for answersDocId',
      )
    }
    if (studyId && study.answersDocId && study.answersDocId !== answersDocId) {
      fail('invalid-argument', 'studyId does not match answersDocId')
    }

    assertStudyAccess(study, uid, isSuperAdmin, {
      allowedRoles,
      message: 'Managing study reports is not permitted',
    })

    const collectionKey = answerCollectionFor(
      answerType || answerData.type || study.testType,
    )
    const answersMap = answerData[collectionKey] || {}
    const answerKey = resolveAnswerKey(answersMap, userDocId)

    return {
      answersDocId,
      userDocId,
      answerKey,
      collectionKey,
      study,
      answersMap,
    }
  }

  /**
   * @param {object} params
   * @param {string} params.uid
   * @param {object} params.input
   * @returns {Promise<{
   *   success: true,
   *   answersDocId: string,
   *   userDocId: string,
   *   answerKey: string,
   * }>}
   */
  async remove({ uid, input }) {
    const context = await this.authorize({ uid, input })

    await this.answerRepository.update(context.answersDocId, {
      [`${context.collectionKey}.${context.answerKey}`]:
        this.FieldValue.delete(),
    })

    const user = await this.userRepository.get(context.userDocId)
    if (user && context.study?.id) {
      await this.userRepository.update(context.userDocId, {
        [`myAnswers.${context.study.id}`]: this.FieldValue.delete(),
      })
    }

    return {
      success: true,
      answersDocId: context.answersDocId,
      userDocId: context.userDocId,
      answerKey: context.answerKey,
    }
  }

  /**
   * @param {object} params
   * @param {string} params.uid
   * @param {object} params.input
   * @returns {Promise<{
   *   success: true,
   *   hidden: boolean,
   *   answersDocId: string,
   *   userDocId: string,
   * }>}
   */
  async setHidden({ uid, input }) {
    const context = await this.authorize({ uid, input })
    if (!context.answersMap[context.answerKey]) {
      fail('not-found', 'Report not found')
    }

    const hidden = input?.hidden === true
    await this.answerRepository.update(context.answersDocId, {
      [`${context.collectionKey}.${context.answerKey}.hidden`]: hidden,
    })

    return {
      success: true,
      hidden,
      answersDocId: context.answersDocId,
      userDocId: context.userDocId,
    }
  }

  /**
   * Corrects whether a participant completed a task. The participant's own
   * answer is kept in `completionEdit`, which is removed again when the
   * correction is undone.
   *
   * @param {object} params
   * @param {string} params.uid
   * @param {object} params.input
   * @returns {Promise<{
   *   answerKey: string,
   *   completed: boolean,
   *   completionEdit: { original: boolean, editedBy: string, editedAt: number }|null,
   * }>}
   */
  async setTaskCompletion({ uid, input }) {
    const { answersDocId, answerKey, collectionKey, study, answersMap } =
      await this.authorize({ uid, input, allowedRoles: [ROLE.ADMIN] })

    const { taskKey, completed } = input
    const answer = answersMap[answerKey]
    const tasks = answer?.tasks || {}
    if (!Object.hasOwn(tasks, taskKey)) fail('not-found', 'Task not found')

    const task = tasks[taskKey]
    const previous = task?.completed === true
    if (!previous && task?.attempted !== true) {
      fail('failed-precondition', 'The participant has not done this task')
    }
    if (previous === completed) {
      return {
        answerKey,
        completed,
        completionEdit: task.completionEdit ?? null,
      }
    }

    const original = task.completionEdit?.original ?? previous
    const completionEdit =
      completed === original
        ? null
        : { original, editedBy: uid, editedAt: Date.now() }

    // `attempted` keeps a task marked as not completed from reading as not
    // started.
    const tasksPath = `${collectionKey}.${answerKey}.tasks`
    if (Array.isArray(tasks)) {
      // A dotted path into an array would replace the whole array with a map.
      const updatedTasks = [...tasks]
      updatedTasks[taskKey] = {
        ...task,
        completed,
        attempted: true,
        completionEdit,
      }
      await this.answerRepository.update(answersDocId, {
        [tasksPath]: updatedTasks,
      })
    } else {
      const taskPath = `${tasksPath}.${taskKey}`
      await this.answerRepository.update(answersDocId, {
        [`${taskPath}.completed`]: completed,
        [`${taskPath}.attempted`]: true,
        [`${taskPath}.completionEdit`]:
          completionEdit ?? this.FieldValue.delete(),
      })
    }

    const actor = await this.userRepository.get(uid)
    await this.auditTrailRepository.create(study.id, {
      action: 'answer.taskCompletionChanged',
      actorId: uid,
      actorEmail: actor?.email || '',
      target: answerKey,
      targetLabel: answer.fullName || answerKey,
      targetType: 'taskAnswer',
      details: {
        taskKey,
        taskName: study.testStructure?.userTasks?.[taskKey]?.taskName || '',
        before: previous,
        after: completed,
      },
    })

    return { answerKey, completed, completionEdit }
  }
}
