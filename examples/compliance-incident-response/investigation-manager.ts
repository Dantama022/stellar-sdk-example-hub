import { IncidentValidationError, appendTimeline, sanitizeString } from './incident-model';
import { Incident, InvestigationTask, InvestigationTaskStatus } from './types';

export interface CreateTaskInput {
  title: string;
  description: string;
  assignedTo: string;
}

export class InvestigationManager {
  private sequence = 0;

  private nextTaskId(): string {
    this.sequence += 1;
    return `task-${String(this.sequence).padStart(4, '0')}`;
  }

  createTask(
    incident: Incident,
    input: CreateTaskInput,
    actorId: string,
    now: string,
  ): InvestigationTask {
    if (!input.title.trim() || !input.assignedTo.trim()) {
      throw new IncidentValidationError('Investigation task requires title and assignedTo');
    }
    const task: InvestigationTask = {
      taskId: this.nextTaskId(),
      incidentId: incident.incidentId,
      title: input.title,
      description: input.description,
      assignedTo: input.assignedTo,
      status: 'pending',
      notes: [],
      unresolvedQuestions: [],
      findingEvidenceRefs: [],
      createdAt: now,
      updatedAt: now,
    };
    incident.tasks.push(task);

    if (incident.status === 'open' || incident.status === 'reopened') {
      const prevStatus = incident.status;
      incident.status = 'investigating';
      appendTimeline(
        incident,
        actorId,
        'investigation_started',
        `Created task ${task.taskId} ("${task.title}") assigned to ${task.assignedTo}`,
        now,
        prevStatus,
        'investigating',
      );
    } else {
      appendTimeline(
        incident,
        actorId,
        'task_created',
        `Created task ${task.taskId} ("${task.title}") assigned to ${task.assignedTo}`,
        now,
        incident.status,
        incident.status,
      );
    }
    return task;
  }

  reassignTask(
    incident: Incident,
    taskId: string,
    newAssignee: string,
    actorId: string,
    reason: string,
    now: string,
  ): InvestigationTask {
    const task = this.findTask(incident, taskId);
    if (!newAssignee.trim()) {
      throw new IncidentValidationError('New assignee must be non-empty');
    }
    const prevAssignee = task.assignedTo;
    task.assignedTo = newAssignee;
    task.updatedAt = now;

    appendTimeline(
      incident,
      actorId,
      'task_reassigned',
      `Reassigned ${taskId}: ${prevAssignee} -> ${newAssignee} (${reason})`,
      now,
      incident.status,
      incident.status,
    );
    return task;
  }

  updateTaskStatus(
    incident: Incident,
    taskId: string,
    status: InvestigationTaskStatus,
    actorId: string,
    note: string,
    now: string,
  ): InvestigationTask {
    const task = this.findTask(incident, taskId);
    const prevStatus = task.status;
    task.status = status;
    task.updatedAt = now;
    if (note.trim()) {
      task.notes.push({ authorId: actorId, timestamp: now, note: sanitizeString(note) });
    }

    appendTimeline(
      incident,
      actorId,
      'task_status_updated',
      `Task ${taskId} status ${prevStatus} -> ${status}${note.trim() ? `: ${note}` : ''}`,
      now,
      incident.status,
      incident.status,
    );
    return task;
  }

  addFinding(
    incident: Incident,
    taskId: string,
    actorId: string,
    note: string,
    findingEvidenceRefs: string[],
    unresolvedQuestions: string[],
    now: string,
  ): InvestigationTask {
    const task = this.findTask(incident, taskId);
    if (!note.trim()) {
      throw new IncidentValidationError('Finding requires non-empty note');
    }
    task.notes.push({ authorId: actorId, timestamp: now, note: sanitizeString(note) });
    for (const ref of findingEvidenceRefs) {
      if (!task.findingEvidenceRefs.includes(ref)) {
        task.findingEvidenceRefs.push(ref);
      }
    }
    for (const q of unresolvedQuestions) {
      if (q.trim() && !task.unresolvedQuestions.includes(q)) {
        task.unresolvedQuestions.push(q);
      }
    }
    task.updatedAt = now;

    appendTimeline(
      incident,
      actorId,
      'finding_recorded',
      `Recorded investigation finding on ${taskId} (refs=${findingEvidenceRefs.join(', ') || 'none'})`,
      now,
      incident.status,
      incident.status,
    );
    return task;
  }

  private findTask(incident: Incident, taskId: string): InvestigationTask {
    const task = incident.tasks.find((t) => t.taskId === taskId);
    if (!task) {
      throw new IncidentValidationError(
        `Task "${taskId}" not found on incident "${incident.incidentId}"`,
      );
    }
    return task;
  }
}
