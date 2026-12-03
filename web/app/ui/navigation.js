// Going from one chat to another, and painting the whole screen again after a change.
import { $, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { saveChats } from '../core/save.js';
import { setSide } from './theme.js';
import { renderList } from './sidebar.js';
import { renderThread, toBottom } from './thread.js';
import { renderChips, syncSend } from './composer.js';
import { dropPrivate, paintPrivate } from '../features/private.js';
import { paintPlan } from '../features/plan.js';
import { paintCanvas } from '../features/canvas.js';
import { renderModes } from './modes.js';

export function openChat(id) { const oc = app.chats.find(x => x.id === id); if (oc && oc.unread) { delete oc.unread; saveChats(); } app.currentId = id; app.draftProject = null; app.pendingFiles = []; renderAll(); toBottom(); $('input').focus(); }
export function newChat() { app.currentId = null; app.draftProject = null; app.pendingFiles = []; app.privateNext = false; renderAll(); $('input').focus(); if (isSmall()) setSide(true); }
export function renderAll() { dropPrivate(); renderList(); renderThread(); renderChips(); renderModes(); syncSend(); paintPrivate(); paintPlan(); paintCanvas(); }
