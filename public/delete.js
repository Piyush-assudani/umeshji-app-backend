document.getElementById('f').onsubmit = async (x) => {
  x.preventDefault();
  const r = await fetch('/api/deletion-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: document.getElementById('e').value, reason: document.getElementById('r').value }) });
  document.getElementById('m').textContent = r.ok ? 'Request received. We will confirm by email.' : 'Please enter a valid email.';
};
