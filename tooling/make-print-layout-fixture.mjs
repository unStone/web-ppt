import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { NS, nvGrp, XML } from './lib/ooxml.mjs';
const entries = unzipSync(readFileSync('fixtures/sample-hidden.pptx'));
const inject = (file, anchor, xml) => {
  const source = strFromU8(entries[file]);
  if (!source.includes(anchor)) throw new Error('固件缺少 ' + anchor);
  entries[file] = strToU8(source.replace(anchor, xml + anchor));
};
const ph = (id, role, x, y, w, h, value = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${role}"/><p:cNvSpPr/><p:nvPr><p:ph type="${role}"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${value}</a:t></a:r></a:p></p:txBody></p:sp>`;
for (const kind of ['notesMaster', 'handoutMaster']) {
  const file = kind + '1.xml';
  const path = 'ppt/' + kind + 's/';
  inject('ppt/presentation.xml', '<p:sldIdLst>', `<p:${kind}IdLst><p:${kind}Id r:id="${kind}"/></p:${kind}IdLst>`);
  inject(
    'ppt/_rels/presentation.xml.rels',
    '</Relationships>',
    `<Relationship Id="${kind}" Type="${NS.r}/${kind}" Target="${kind}s/${file}"/>`,
  );
  inject(
    '[Content_Types].xml',
    '</Types>',
    `<Override PartName="/${path + file}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.${kind}+xml"/>`,
  );
  const fields =
    ph(2, 'hdr', 320000, 120000, 2200000, 300000, 'Confidential')
    + ph(3, 'ftr', 320000, 8700000, 3200000, 300000, 'Review')
    + ph(4, 'dt', 4600000, 120000, 2000000, 300000, '2026-12-21')
    + ph(5, 'sldNum', 5700000, 8700000, 500000, 300000);
  const body =
    kind === 'notesMaster' ? ph(6, 'sldImg', 685800, 640000, 4200000, 3000000) + ph(7, 'body', 1371600, 3657600, 4800600, 4500000) : '';
  entries[path + file] = strToU8(
    XML
      + `<p:${kind} xmlns:p="${NS.p}" xmlns:a="${NS.a}"><p:cSld><p:spTree>${nvGrp + fields + body}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:${kind}>`,
  );
  entries[path + '_rels/' + file + '.rels'] = strToU8(
    XML + `<Relationships xmlns="${NS.rel}"><Relationship Id="rId1" Type="${NS.r}/theme" Target="../theme/theme1.xml"/></Relationships>`,
  );
}
mkdirSync('fixtures/print', { recursive: true });
writeFileSync('fixtures/print/masters.pptx', zipSync(entries, { mtime: new Date(1980, 0, 1) }));
