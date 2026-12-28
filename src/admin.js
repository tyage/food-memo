import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from './firebase.js';
import { el, showToast } from './dom.js';
import { state, els } from './state.js';

export function renderMembersModal() {
  if (!state.isAdmin) return;

  const requests = state.adminRequests;
  els.pendingRequestsSection.hidden = requests.length === 0;
  els.pendingRequestsList.replaceChildren(
    ...requests.map((req) =>
      el(
        'div',
        { className: 'member-row' },
        el(
          'div',
          { className: 'member-info' },
          el('div', { className: 'member-email' }, req.email),
          el('div', { className: 'member-meta' }, req.displayName || '名前未設定')
        ),
        el(
          'div',
          { className: 'member-actions' },
          el(
            'button',
            { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => approveRequest(req) },
            '許可する'
          ),
          el(
            'button',
            { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => rejectRequest(req) },
            '却下'
          )
        )
      )
    )
  );

  const members = state.adminAllowedUsers;
  if (members.length === 0) {
    els.approvedMembersList.replaceChildren(
      el(
        'p',
        { className: 'empty-list-note' },
        '登録されているメンバーはまだありません（管理者は常に利用できます）。'
      )
    );
    return;
  }

  els.approvedMembersList.replaceChildren(
    ...members.map((member) => {
      const isRevoked = member.status === 'revoked';
      const metaNode =
        member.displayName || isRevoked
          ? el(
              'div',
              { className: 'member-meta' },
              isRevoked && el('span', { className: 'exception-badge is-warning' }, '停止中'),
              member.displayName &&
                el('span', null, isRevoked ? ` ${member.displayName}` : member.displayName)
            )
          : null;

      return el(
        'div',
        { className: 'member-row' },
        el(
          'div',
          { className: 'member-info' },
          el('div', { className: 'member-email' }, member.email),
          metaNode
        ),
        el(
          'div',
          { className: 'member-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              onClick: () => setMemberStatus(member, isRevoked ? 'approved' : 'revoked')
            },
            isRevoked ? '再開する' : '停止する'
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn-text btn-danger-text',
              onClick: () => removeMember(member)
            },
            '削除'
          )
        )
      );
    })
  );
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
