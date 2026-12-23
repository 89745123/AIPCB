const pages = await pagesOf();
let extra = null;
try { extra = await eda.dmt_Schematic.getAllSchematicsInfo(); } catch (e) { extra = String(e && e.message || e); }
return { count: pages.length, pages, extra };
