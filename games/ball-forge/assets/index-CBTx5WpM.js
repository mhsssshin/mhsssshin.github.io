// This file name belonged to an older build. A cached page still asking for it is sent to the current one, once.
if (!/[?&]r=/.test(location.search)) location.replace(location.pathname + '?r=' + Date.now());
