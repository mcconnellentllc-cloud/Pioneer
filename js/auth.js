(function() {
    var AT_BASE = 'app1NuXlsl0KMFbxW';
    var AT_TOKEN = 'patHIt2PyWkCWV1cz.f237c55211f452d9778946cac976bea1752fb173ecff3c81225fb1b2a1288120';
    var params = new URLSearchParams(window.location.search);
    var page = window.location.pathname.split('/').pop() || 'index.html';

    if (params.get('key') && params.get('key').toLowerCase() === 'mcconnell') {
        localStorage.setItem('memberAuth', 'true');
        var who = params.get('who');
        if (who) localStorage.setItem('memberName', decodeURIComponent(who));
        var name = who ? decodeURIComponent(who) : 'Unknown';
        fetch('https://api.airtable.com/v0/' + AT_BASE + '/' + encodeURIComponent('Logins'), {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + AT_TOKEN, 'Content-Type': 'application/json' },
            body: JSON.stringify({ records: [{ fields: { 'Name': name, 'Method': 'magic link', 'Page': page, 'Timestamp': new Date().toISOString() } }] })
        }).catch(function() {});
        window.history.replaceState({}, '', window.location.pathname);
    }

    if (localStorage.getItem('memberAuth') !== 'true') {
        window.location.href = 'members.html';
        return;
    }

    var visitor = localStorage.getItem('memberName') || 'Member';
    fetch('https://api.airtable.com/v0/' + AT_BASE + '/' + encodeURIComponent('PageViews'), {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + AT_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ records: [{ fields: { 'Visitor': visitor, 'Page': page, 'Referrer': document.referrer || '(direct)', 'Timestamp': new Date().toISOString() } }] })
    }).catch(function() {});
})();
