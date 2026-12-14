import {ELEARNING} from './elearning'
import {accessAssignmentFiles, assignmentFileRequest} from './plugin-assignment-files'
import {assignmentRows, getSubmissionState, submissionInput, submitAssignment} from './plugin-submission'
import type {Operation, ServiceAdapter, ServiceContext} from './plugin-services'

function assignmentKey({courseId, assignmentId}: { courseId: string; assignmentId: string }) {
    return [courseId, assignmentId].join(':')
}

async function assignments(context: ServiceContext) {
    const rows = await context.query(assignmentRows)
    context.check()
    const {db, username} = context
    const existing = new Set(db.getTodos(username).flatMap(({elearning}) =>
        elearning ? [assignmentKey(elearning)] : []))
    return rows.filter(row =>
        existing.has(assignmentKey(row)) || !db.hasElearningImport(username, row.courseId, row.assignmentId))
}

function resource(kind: 'read' | 'download' | 'open') {
    return {
        kind, timeoutMs: 90000,
        run({accounts, parent, signal, check}: ServiceContext, params: Record<string, string>) {
            return accessAssignmentFiles(kind, assignmentFileRequest(params), accounts, parent, signal, check)
        }
    }
}

function submit(type: 'file' | 'text') {
    return ({accounts, parent, check, signal}: ServiceContext, params: Record<string, string>) =>
        submitAssignment(submissionInput({...params, type}), accounts, parent, check, signal)
}

export const elearningService: ServiceAdapter = {
    origin: ELEARNING,
    identity: 'fudan-uis',
    operations: new Map<string, Operation>([
        ['assignments', {kind: 'read', permissions: ['todos'], run: assignments}],
        ['submission', {
            kind: 'read', run: (context, params) =>
                context.query(read => getSubmissionState(read, params))
        }],
        ['submitText', {kind: 'write', run: submit('text')}],
        ['submitFiles', {kind: 'upload', run: submit('file')}],
        ['attachments', resource('read')],
        ['attachment', resource('download')],
        ['assignment', resource('open')]
    ])
}
