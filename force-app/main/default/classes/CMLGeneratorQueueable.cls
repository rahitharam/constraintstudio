/**
 * @description Queueable wrapper for CMLGeneratorV2 to handle session ID issues.
 * Runs in system context where UserInfo.getSessionId() returns a valid API session ID.
 * Supports deactivate-first flow: if the model is already active, deactivates before re-deploying.
 */
public class CMLGeneratorQueueable implements Queueable, Database.AllowsCallouts {

    private static final String API_VERSION = 'v65.0';
    private Boolean deactivateFirst;

    public CMLGeneratorQueueable() {
        this.deactivateFirst = false;
    }

    public CMLGeneratorQueueable(Boolean deactivateFirst) {
        this.deactivateFirst = deactivateFirst;
    }

    public void execute(QueueableContext context) {
        try {
            System.debug('=== CMLGeneratorQueueable Started (deactivateFirst=' + this.deactivateFirst + ') ===');

            if (this.deactivateFirst) {
                deactivateIfActive();
            }

            String result = CMLGeneratorV2.execute();
            System.debug('=== CMLGeneratorQueueable Completed ===');
            System.debug('Result: ' + result);
        } catch (Exception e) {
            System.debug(LoggingLevel.ERROR, 'CMLGeneratorQueueable Error: ' + e.getMessage());
            System.debug(LoggingLevel.ERROR, 'Stack Trace: ' + e.getStackTraceString());
            throw e;
        }
    }

    /**
     * @description Enqueue with auto-detect: checks if currently active and deactivates first if needed.
     */
    public static Id enqueueWithDeactivate() {
        Boolean isActive = false;
        List<ExpressionSet> esList = [SELECT Id FROM ExpressionSet WHERE ApiName = 'PCM_All' LIMIT 1];
        if (!esList.isEmpty()) {
            List<ExpressionSetVersion> versions = [
                SELECT Id, IsActive FROM ExpressionSetVersion
                WHERE ExpressionSetId = :esList[0].Id
                ORDER BY VersionNumber DESC LIMIT 1
            ];
            isActive = !versions.isEmpty() && versions[0].IsActive;
        }
        return System.enqueueJob(new CMLGeneratorQueueable(isActive));
    }

    public static Id enqueue() {
        return System.enqueueJob(new CMLGeneratorQueueable());
    }

    private void deactivateIfActive() {
        List<ExpressionSet> esList = [SELECT Id FROM ExpressionSet WHERE ApiName = 'PCM_All' LIMIT 1];
        if (esList.isEmpty()) return;

        List<ExpressionSetVersion> versions = [
            SELECT Id, IsActive FROM ExpressionSetVersion
            WHERE ExpressionSetId = :esList[0].Id
            ORDER BY VersionNumber DESC LIMIT 1
        ];
        if (versions.isEmpty() || !versions[0].IsActive) return;

        System.debug('[Queueable] Model is active — deactivating first...');
        String url = URL.getOrgDomainUrl().toExternalForm() +
            '/services/data/' + API_VERSION + '/industries/constraints/' +
            esList[0].Id + '/versions/' + versions[0].Id;

        HttpRequest req = new HttpRequest();
        req.setEndpoint(url);
        req.setMethod('PATCH');
        req.setHeader('Authorization', 'Bearer ' + UserInfo.getSessionId());
        req.setHeader('Content-Type', 'application/json');
        req.setBody('{"status":"Inactive"}');

        HttpResponse res = new Http().send(req);
        System.debug('[Queueable] Deactivate response: ' + res.getStatusCode() + ' ' + res.getBody());
        if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
            throw new CMLGeneratorV2.CMLGeneratorException('Deactivation failed: ' + res.getBody());
        }
        System.debug('[Queueable] Deactivation succeeded.');
    }
}
