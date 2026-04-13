/**
 * @description Service class for CML Visualizer — provides two data sources:
 * 1. getDeployedCML(): reads the last-activated CML from ExpressionSetDefinitionVersion blob
 * 2. previewCMLModel(): runs CMLGeneratorV2 phases 1-5 read-only, returns structured JSON
 */
public with sharing class CMLVisualizerService {
  private static final String ALLOWED_EXPRESSION_SET = 'PCM_All';

  /**
   * @description Reads the last-activated CML text from the ConstraintModel blob
   * on ExpressionSetDefinitionVersion for PCM_All.
   * @return Map with 'cml' (String), 'isActive' (Boolean), 'lastModifiedDate' (Datetime)
   */
  public static Map<String, Object> getDeployedCML() {
    Map<String, Object> result = new Map<String, Object>();
    result.put('cml', '');
    result.put('isActive', false);
    result.put('lastModifiedDate', null);

    List<ExpressionSetDefinitionVersion> versions = [
      SELECT
        Id,
        ConstraintModel,
        VersionNumber,
        LastModifiedDate,
        ExpressionSetDefinition.DeveloperName
      FROM ExpressionSetDefinitionVersion
      WHERE ExpressionSetDefinition.DeveloperName = :ALLOWED_EXPRESSION_SET
      ORDER BY VersionNumber DESC
      LIMIT 1
    ];

    if (versions.isEmpty()) {
      return result;
    }

    ExpressionSetDefinitionVersion esdv = versions[0];
    result.put('lastModifiedDate', esdv.LastModifiedDate);

    // Decode the ConstraintModel blob
    if (esdv.ConstraintModel != null) {
      String cmlText = esdv.ConstraintModel.toString();
      result.put('cml', cmlText);
    }

    // Check activation status
    List<ExpressionSet> esList = [
      SELECT Id
      FROM ExpressionSet
      WHERE ApiName = :ALLOWED_EXPRESSION_SET
      LIMIT 1
    ];
    if (!esList.isEmpty()) {
      List<ExpressionSetVersion> esVersions = [
        SELECT Id, IsActive
        FROM ExpressionSetVersion
        WHERE ExpressionSetId = :esList[0].Id
        ORDER BY VersionNumber DESC
        LIMIT 1
      ];
      if (!esVersions.isEmpty()) {
        result.put('isActive', esVersions[0].IsActive);
      }
    }

    return result;
  }

  /**
   * @description Runs CMLGeneratorV2 phases 1-5 (collect, build, inject, prune, generate)
   * WITHOUT deploying. Returns the complete generated CML string — identical format
   * to the deployed CML blob, allowing the visualizer to use the same parser.
   * @return Map with 'cml' (String), 'isPreview' (Boolean)
   */
  public static Map<String, Object> previewCMLModel() {
    Map<String, Object> result = new Map<String, Object>();
    result.put('cml', '');
    result.put('isPreview', true);

    String cmlText = CMLGeneratorV2.preview();
    result.put('cml', cmlText);

    return result;
  }
}
