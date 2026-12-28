/* Brainwaves — drawn profile faces, shared by the TV and phones.
 * Each face is a 64x64 SVG with no background; the frame behind it is tinted with the player's colour.
 * window.BW.faceSvg(id) returns markup; window.BW.FACE_IDS lists the faces players can pick (robot is for bots).
 */
(() => {
  const ink = '#2B1E10';
  const FACES = {
    cat: `<path d="M14 24 L19 9 L28 21 Z M50 24 L45 9 L36 21 Z" fill="#E98A3C"/><circle cx="32" cy="37" r="20" fill="#F0A04E"/>
      <circle cx="25" cy="35" r="2.8" fill="${ink}"/><circle cx="39" cy="35" r="2.8" fill="${ink}"/>
      <path d="M29 42 l3 2 l3 -2" stroke="${ink}" stroke-width="2" fill="none" stroke-linecap="round"/>
      <path d="M8 41h12M8 45h12M44 41h12M44 45h12" stroke="#B5652A" stroke-width="1.5"/>`,
    frog: `<circle cx="21" cy="23" r="9" fill="#7CC36A"/><circle cx="43" cy="23" r="9" fill="#7CC36A"/><ellipse cx="32" cy="41" rx="22" ry="17" fill="#7CC36A"/>
      <circle cx="21" cy="22" r="4" fill="#fff"/><circle cx="43" cy="22" r="4" fill="#fff"/><circle cx="21" cy="22" r="2" fill="#1F2A1A"/><circle cx="43" cy="22" r="2" fill="#1F2A1A"/>
      <path d="M20 45q12 8 24 0" stroke="#2F5E28" stroke-width="2.5" fill="none" stroke-linecap="round"/>`,
    potato: `<ellipse cx="32" cy="37" rx="19" ry="23" fill="#D9A55B"/><circle cx="22" cy="46" r="1.6" fill="#B07F3C"/><circle cx="41" cy="26" r="1.6" fill="#B07F3C"/><circle cx="40" cy="49" r="1.4" fill="#B07F3C"/>
      <circle cx="26" cy="32" r="3" fill="${ink}"/><circle cx="38" cy="32" r="3" fill="${ink}"/>
      <path d="M25 41q7 6 14 0" stroke="${ink}" stroke-width="2.5" fill="none" stroke-linecap="round"/>`,
    owl: `<path d="M14 18 L22 25 M50 18 L42 25" stroke="#6B4F99" stroke-width="3" stroke-linecap="round"/><ellipse cx="32" cy="38" rx="20" ry="22" fill="#9B7FD1"/>
      <circle cx="24" cy="32" r="7" fill="#F4EFE3"/><circle cx="40" cy="32" r="7" fill="#F4EFE3"/><circle cx="24" cy="32" r="3" fill="#2A1F3D"/><circle cx="40" cy="32" r="3" fill="#2A1F3D"/>
      <path d="M29 40 L32 45 L35 40 Z" fill="#F0A64A"/>`,
    fox: `<path d="M12 14 L24 26 L14 32 Z M52 14 L40 26 L50 32 Z" fill="#D9622B"/><path d="M12 26 Q32 10 52 26 L44 46 Q32 58 20 46 Z" fill="#E8783A"/>
      <path d="M20 40 Q32 56 44 40 Q38 48 32 48 Q26 48 20 40 Z" fill="#FBEFE0"/>
      <circle cx="25" cy="33" r="2.6" fill="${ink}"/><circle cx="39" cy="33" r="2.6" fill="${ink}"/><circle cx="32" cy="44" r="2.4" fill="${ink}"/>`,
    bear: `<circle cx="17" cy="19" r="7" fill="#8C5A3C"/><circle cx="47" cy="19" r="7" fill="#8C5A3C"/><circle cx="32" cy="36" r="21" fill="#A06A46"/>
      <ellipse cx="32" cy="43" rx="10" ry="8" fill="#E2C2A0"/><circle cx="25" cy="32" r="2.8" fill="${ink}"/><circle cx="39" cy="32" r="2.8" fill="${ink}"/>
      <ellipse cx="32" cy="40" rx="3.2" ry="2.4" fill="${ink}"/>`,
    panda: `<circle cx="17" cy="19" r="7" fill="#2A2A2A"/><circle cx="47" cy="19" r="7" fill="#2A2A2A"/><circle cx="32" cy="36" r="21" fill="#FAFAF7"/>
      <ellipse cx="24" cy="33" rx="5" ry="6.5" fill="#2A2A2A" transform="rotate(-20 24 33)"/><ellipse cx="40" cy="33" rx="5" ry="6.5" fill="#2A2A2A" transform="rotate(20 40 33)"/>
      <circle cx="24" cy="33" r="1.6" fill="#fff"/><circle cx="40" cy="33" r="1.6" fill="#fff"/><ellipse cx="32" cy="42" rx="3" ry="2.2" fill="#2A2A2A"/>`,
    robot: `<line x1="32" y1="9" x2="32" y2="17" stroke="#5E6B7A" stroke-width="3"/><circle cx="32" cy="8" r="3.5" fill="#5E6B7A"/>
      <rect x="14" y="17" width="36" height="29" rx="10" fill="#EEF2F6" stroke="#5E6B7A" stroke-width="2.5"/><rect x="19" y="23" width="26" height="13" rx="6" fill="#1E2632"/>
      <circle cx="27" cy="29.5" r="3" fill="#7FE6FF"/><circle cx="37" cy="29.5" r="3" fill="#7FE6FF"/>
      <rect x="20" y="48" width="24" height="16" rx="5" fill="#EEF2F6" stroke="#5E6B7A" stroke-width="2.5"/>`,
  };

  window.BW = window.BW || {};
  window.BW.FACE_IDS = ['cat', 'frog', 'potato', 'owl', 'fox', 'bear', 'panda'];
  window.BW.faceSvg = (id, label) => `<svg viewBox="0 0 64 64" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${FACES[id] || FACES.cat}</svg>`;

  // Framed avatar for a player: their drawn face on a tile tinted with their colour.
  window.BW.avatar = (p, cls = '') => {
    const face = (p && p.face) || (p && p.bot ? 'robot' : 'cat');
    const color = (p && p.color) || '#5AB8F0';
    return `<span class="av ${cls}" style="--pc:${color}">${window.BW.faceSvg(face)}</span>`;
  };
})();
