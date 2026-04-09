/**
 * @description Controller class for CML Generator Lightning Web Component
 * Provides @AuraEnabled methods for UI interaction
 */
public with sharing class CMLGeneratorController {
  /**
   * @description Executes the CML generation process using Queueable
   * This avoids session ID issues by running in a system context
   * @return String Success message with job ID
   */
  @AuraEnabled
  public static String generateCML() {
    try {
      // Enqueue the job to run in system context
      Id jobId = CMLGeneratorQueueable.enqueue();

      return 'CML deployment job started successfully. Job ID: ' +
        jobId +
        '. Check the debug logs for results.';
    } catch (Exception e) {
      // Log the error
      System.debug(
        LoggingLevel.ERROR,
        'CMLGeneratorController Error: ' + e.getMessage()
      );
      System.debug(
        LoggingLevel.ERROR,
        'Stack Trace: ' + e.getStackTraceString()
      );

      // Throw AuraHandledException for proper LWC error handling
      throw new AuraHandledException(
        'Error starting CML generation: ' + e.getMessage()
      );
    }
  }

  /**
   * @description Checks if the PCM_All ExpressionSet exists
   * @return Boolean True if PCM_All exists
   */
  @AuraEnabled(cacheable=true)
  public static Boolean checkPCMAllExists() {
    try {
      List<ExpressionSetDefinition> expressionSets = [
        SELECT Id, DeveloperName
        FROM ExpressionSetDefinition
        WHERE DeveloperName = 'PCM_All'
        LIMIT 1
      ];
      return !expressionSets.isEmpty();
    } catch (Exception e) {
      System.debug(
        LoggingLevel.ERROR,
        'Error checking PCM_All: ' + e.getMessage()
      );
      return false;
    }
  }

  /**
   * @description Gets count of ALL CML Snippets available for processing
   * @return Integer Count of snippets
   */
  @AuraEnabled(cacheable=true)
  public static Integer getSnippetCount() {
    try {
      return [
        SELECT COUNT()
        FROM CMLSnippet__c
      ];
    } catch (Exception e) {
      System.debug(
        LoggingLevel.ERROR,
        'Error getting snippet count: ' + e.getMessage()
      );
      return 0;
    }
  }

  @AuraEnabled(cacheable=true)
  public static Map<String, Integer> getSnippetCountByType() {
    Map<String, Integer> counts = new Map<String, Integer>();
    try {
      for (AggregateResult ar : [
        SELECT Type__c, COUNT(Id) cnt
        FROM CMLSnippet__c
        GROUP BY Type__c
      ]) {
        counts.put((String) ar.get('Type__c'), (Integer) ar.get('cnt'));
      }
    } catch (Exception e) {
      System.debug(
        LoggingLevel.ERROR,
        'Error getting snippet counts: ' + e.getMessage()
      );
    }
    return counts;
  }

  // ==================== Activate / Deactivate ====================

  private static final String API_VERSION = 'v65.0';

  /**
   * @description Gets the current activation status of the PCM_All constraint model.
   */
  @AuraEnabled
  public static Map<String, Object> getConstraintModelStatus() {
    Map<String, Object> result = new Map<String, Object>();
    result.put('exists', false);
    result.put('isActive', false);
    try {
      List<ExpressionSet> esList = [
        SELECT Id
        FROM ExpressionSet
        WHERE ApiName = 'PCM_All'
        LIMIT 1
      ];
      if (esList.isEmpty())
        return result;
      Id expressionSetId = esList[0].Id;
      result.put('exists', true);
      result.put('expressionSetId', expressionSetId);

      List<ExpressionSetVersion> versions = [
        SELECT Id, IsActive, VersionNumber
        FROM ExpressionSetVersion
        WHERE ExpressionSetId = :expressionSetId
        ORDER BY VersionNumber DESC
        LIMIT 1
      ];
      if (!versions.isEmpty()) {
        result.put('versionId', versions[0].Id);
        result.put('isActive', versions[0].IsActive);
      }
    } catch (Exception e) {
      System.debug(
        LoggingLevel.ERROR,
        'Error getting constraint status: ' + e.getMessage()
      );
    }
    return result;
  }

  /**
   * @description Deactivates the PCM_All constraint model via the Industries Constraints
   * Connect API (PATCH with status = Inactive). Removes model from NearCore solver.
   */
  @AuraEnabled
  public static String deactivateConstraintModel() {
    try {
      ConstraintEndpointInfo info = getConstraintEndpointInfo();
      if (!info.isActive) {
        return 'Constraint model is already inactive.';
      }
      callConstraintApi(
        info.expressionSetId,
        info.versionId,
        '{"status":"Inactive"}'
      );
      return 'Constraint model unpublished successfully.';
    } catch (AuraHandledException e) {
      throw e;
    } catch (Exception e) {
      throw new AuraHandledException('Deactivation error: ' + e.getMessage());
    }
  }

  /**
   * @description Activates the PCM_All constraint model.
   * If already active, deactivates first, then re-generates and deploys.
   * Runs synchronously (not Queueable) so the caller gets immediate feedback.
   */
  @AuraEnabled
  public static String activateConstraintModel() {
    try {
      // Deactivate-if-active + generate + deploy + activate all happen inside execute()
      // to keep all callouts before DML in one clean transaction.
      String result = CMLGeneratorV2.executeWithDeactivate();
      return result;
    } catch (AuraHandledException e) {
      throw e;
    } catch (Exception e) {
      throw new AuraHandledException('Activation error: ' + e.getMessage());
    }
  }

  // --- Helper: resolve ExpressionSet + Version IDs and active state ---
  private class ConstraintEndpointInfo {
    public Id expressionSetId;
    public Id versionId;
    public Boolean isActive;
  }

  private static ConstraintEndpointInfo getConstraintEndpointInfo() {
    List<ExpressionSet> esList = [
      SELECT Id
      FROM ExpressionSet
      WHERE ApiName = 'PCM_All'
      LIMIT 1
    ];
    if (esList.isEmpty()) {
      throw new AuraHandledException('ExpressionSet "PCM_All" not found.');
    }
    List<ExpressionSetVersion> versions = [
      SELECT Id, IsActive, VersionNumber
      FROM ExpressionSetVersion
      WHERE ExpressionSetId = :esList[0].Id
      ORDER BY VersionNumber DESC
      LIMIT 1
    ];
    if (versions.isEmpty()) {
      throw new AuraHandledException(
        'No ExpressionSetVersion found for PCM_All.'
      );
    }
    ConstraintEndpointInfo info = new ConstraintEndpointInfo();
    info.expressionSetId = esList[0].Id;
    info.versionId = versions[0].Id;
    info.isActive = versions[0].IsActive;
    return info;
  }

  // --- Helper: call PATCH /industries/constraints/{esId}/versions/{vId} ---
  private static void callConstraintApi(
    Id expressionSetId,
    Id versionId,
    String body
  ) {
    String sessionId = Page.CMLSessionId.getContent().toString().trim();
    if (String.isBlank(sessionId)) {
      throw new AuraHandledException('Unable to obtain session ID.');
    }
    String url =
      URL.getOrgDomainUrl().toExternalForm() +
      '/services/data/' +
      API_VERSION +
      '/industries/constraints/' +
      expressionSetId +
      '/versions/' +
      versionId;

    HttpRequest req = new HttpRequest();
    req.setEndpoint(url);
    req.setMethod('PATCH');
    req.setTimeout(120000);
    req.setHeader('Authorization', 'Bearer ' + sessionId);
    req.setHeader('Content-Type', 'application/json');
    req.setBody(body);

    HttpResponse res = new Http().send(req);
    System.debug(
      '[ConstraintAPI] ' + res.getStatusCode() + ': ' + res.getBody()
    );
    if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
      throw new AuraHandledException(
        'Connect API failed (' + res.getStatusCode() + '): ' + res.getBody()
      );
    }
  }
}
