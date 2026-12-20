import {
  admin,
  functions,
  requireAuth,
  validateRequest,
  mapHttpsError,
} from '../../../core/firebase/index.js'
import { FirestoreSubcollectionRepository } from '../../../core/repositories/index.js'
import {
  FirestoreUserRepository,
  FirestoreAnswerRepository,
  FirestoreStudyRepository,
} from '../../../shared/repositories/index.js'
import { buildAuditEvent } from '../../../utils/auditTrail.js'
import { StudyReportService } from '../service/StudyReportService.js'
import { setTaskCompletionValidator } from '../validators/studyReportValidators.js'

/**
 * Callable entry point: correct whether a participant completed a task.
 */
export const setTaskCompletion = functions.onCall({
  middlewares: [
    mapHttpsError(functions, 'Task completion update failed'),
    requireAuth,
    validateRequest(setTaskCompletionValidator),
  ],
  handler: async (request) => {
    const db = admin.firestore()
    const service = new StudyReportService({
      userRepository: new FirestoreUserRepository(db),
      answerRepository: new FirestoreAnswerRepository(db),
      studyRepository: new FirestoreStudyRepository(db),
      FieldValue: admin.firestore.FieldValue,
      auditTrailRepository: new FirestoreSubcollectionRepository(
        'tests',
        'auditTrail',
        db,
        undefined,
        buildAuditEvent,
      ),
    })

    return service.setTaskCompletion({
      uid: request.auth.uid,
      input: request.data || {},
    })
  },
})
