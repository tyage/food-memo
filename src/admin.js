import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from './firebase.js';
import { state, els, showToast } from './state.js';

export function renderMembersModal() {
  if (!state.isAdmin) return;

  const requests = state.adminRequests;
  els.pendingRequestsSection.hidden = requests.length === 0;
  els.pendingRequestsList.innerHTML = '';
  for (const req of requests) {
    const row = document.createElement('div');
    row.className = 'member-row';
    const info = document.createElement('div');
    info.className = 'member-info';
    info.innerHTML = `
      <div class="member-email"></div>
      <div class="member-meta"></div>
    `;
    info.querySelector('.member-email').textContent = req.email;
    info.querySelector('.member-meta').textContent = req.displayName || '名前未設定';

    const actions = document.createElement('div');
    actions.className = 'member-actions';

    const btnApprove = document.createElement('button');
    btnApprove.type = 'button';
    btnApprove.className = 'btn btn-primary btn-sm';
    btnApprove.textContent = '許可する';
    btnApprove.addEventListener('click', () => approveRequest(req));

    const btnReject = document.createElement('button');
    btnReject.type = 'button';
    btnReject.className = 'btn btn-secondary btn-sm';
    btnReject.textContent = '却下';
    btnReject.addEventListener('click', () => rejectRequest(req));

    actions.append(btnApprove, btnReject);
    row.append(info, actions);
    els.pendingRequestsList.appendChild(row);
  }

  const members = state.adminAllowedUsers;
  els.approvedMembersList.innerHTML = '';
  if (members.length === 0) {
    els.approvedMembersList.innerHTML =
      '<p class="empty-list-note">登録されているメンバーはまだありません（管理者は常に利用できます）。</p>';
    return;
  }

  for (const member of members) {
    const row = document.createElement('div');
    row.className = 'member-row';
    const info = document.createElement('div');
    info.className = 'member-info';

    const emailEl = document.createElement('div');
    emailEl.className = 'member-email';
    emailEl.textContent = member.email;
    info.appendChild(emailEl);

    if (member.displayName || member.status === 'revoked') {
      const metaEl = document.createElement('div');
      metaEl.className = 'member-meta';
      if (member.status === 'revoked') {
        const badge = document.createElement('span');
        badge.className = 'exception-badge is-warning';
        badge.textContent = '停止中';
        metaEl.appendChild(badge);
      }
      if (member.displayName) {
        const nameSpan = document.createElement('span');
        nameSpan.textContent =
          member.status === 'revoked' ? ` ${member.displayName}` : member.displayName;
        metaEl.appendChild(nameSpan);
      }
      info.appendChild(metaEl);
    }

    const actions = document.createElement('div');
    actions.className = 'member-actions';

    const btnToggle = document.createElement('button');
    btnToggle.type = 'button';
    btnToggle.className = 'btn btn-secondary btn-sm';
    const isRevoked = member.status === 'revoked';
    btnToggle.textContent = isRevoked ? '再開する' : '停止する';
    btnToggle.addEventListener('click', () =>
      setMemberStatus(member, isRevoked ? 'approved' : 'revoked')
    );

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn-text btn-danger-text';
    btnDel.textContent = '削除';
    btnDel.addEventListener('click', () => removeMember(member));

    actions.append(btnToggle, btnDel);
    row.append(info, actions);
    els.approvedMembersList.appendChild(row);
  }
}

async function upsertAllowedUser(emailRaw, displayName = '') {
  const email = emailRaw.trim().toLowerCase();
  if (email.length > 254 || !/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) {
    showToast('正しいメールアドレスを入力してください');
    return false;
  }
  const selfEmail = (state.currentUser?.email || '').trim().toLowerCase();
  if (selfEmail && email === selfEmail) {
    showToast('管理者は登録しなくても利用できます');
    return false;
  }

  const existing = state.adminAllowedUsers.find((u) => u.email === email);
  const ref = doc(db, 'allowedUsers', email);
  try {
    if (existing) {
      await updateDoc(ref, {
        status: 'approved',
        displayName: (displayName || existing.displayName || '').slice(0, 120),
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(ref, {
        email,
        status: 'approved',
        displayName: displayName.slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    return true;
  } catch (err) {
    handleFirestoreError(
      err,
      existing ? OperationType.UPDATE : OperationType.CREATE,
      `allowedUsers/${email}`
    );
    showToast('メンバーの更新に失敗しました');
    return false;
  }
}

async function approveRequest(req) {
  const ok = await upsertAllowedUser(req.email, req.displayName || '');
  if (!ok) return;
  try {
    await deleteDoc(doc(db, 'accessRequests', req.uid));
    showToast(`${req.email} を許可しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `accessRequests/${req.uid}`);
  }
}

async function rejectRequest(req) {
  try {
    await deleteDoc(doc(db, 'accessRequests', req.uid));
    showToast(`${req.email} の申請を却下しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `accessRequests/${req.uid}`);
    showToast('申請の却下に失敗しました');
  }
}

async function setMemberStatus(member, nextStatus) {
  try {
    await updateDoc(doc(db, 'allowedUsers', member.email), {
      status: nextStatus,
      updatedAt: serverTimestamp()
    });
    showToast(
      nextStatus === 'approved' ? `${member.email} を再開しました` : `${member.email} を停止しました`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `allowedUsers/${member.email}`);
    showToast('状態の更新に失敗しました');
  }
}

async function removeMember(member) {
  try {
    await deleteDoc(doc(db, 'allowedUsers', member.email));
    showToast(`${member.email} を削除しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `allowedUsers/${member.email}`);
    showToast('削除に失敗しました');
  }
}

export function initAdminUI() {
  els.btnOpenMembers.addEventListener('click', () => {
    renderMembersModal();
    els.membersModal.hidden = false;
  });

  els.btnCloseMembers.addEventListener('click', () => {
    els.membersModal.hidden = true;
  });

  els.addMemberForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = els.inputMemberEmail.value;
    const ok = await upsertAllowedUser(raw, '');
    if (ok) {
      els.inputMemberEmail.value = '';
      showToast(`${raw.trim().toLowerCase()} を許可しました`);
    }
  });
}
