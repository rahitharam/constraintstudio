public with sharing class CMLNameUtils {

    // Sanitize name for CML: keep alphanumeric + underscore, strip leading digits,
    // prefix with Item_ if fully numeric. Matches pcmGenerator's getTypeName().
    public static String sanitizeCmlName(String name) {
        if (String.isBlank(name)) return 'Unknown';
        String s = name.replaceAll('[^a-zA-Z0-9_]', '');
        String stripped = s.replaceFirst('^[^a-zA-Z]+', '');
        if (String.isBlank(stripped)) {
            return 'Item_' + s;
        }
        return stripped;
    }

    public static String toPascalCase(String input) {
        if (String.isBlank(input)) return 'Unknown';
        List<String> words = input.split('[^a-zA-Z0-9]+');
        String result = '';
        for (String word : words) {
            if (String.isNotBlank(word)) {
                result += word.substring(0, 1).toUpperCase() + word.substring(1);
            }
        }
        if (String.isBlank(result)) return 'Unknown';
        result = result.replaceFirst('^[0-9]+', '');
        if (String.isBlank(result)) return 'Item_' + input.replaceAll('[^a-zA-Z0-9_]', '');
        return result;
    }
}
