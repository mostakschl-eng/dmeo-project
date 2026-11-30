package com.ivac.otpbridge.databinding;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.viewbinding.ViewBinding;
import androidx.viewbinding.ViewBindings;
import com.ivac.otpbridge.R;

/* JADX INFO: loaded from: classes4.dex */
public final class ActivityMainBinding implements ViewBinding {
    public final EditText phone;
    private final ScrollView rootView;
    public final Button saveAndConnect;
    public final EditText serverUrl;
    public final TextView status;

    private ActivityMainBinding(ScrollView rootView, EditText phone, Button saveAndConnect, EditText serverUrl, TextView status) {
        this.rootView = rootView;
        this.phone = phone;
        this.saveAndConnect = saveAndConnect;
        this.serverUrl = serverUrl;
        this.status = status;
    }

    @Override // androidx.viewbinding.ViewBinding
    public ScrollView getRoot() {
        return this.rootView;
    }

    public static ActivityMainBinding inflate(LayoutInflater inflater) {
        return inflate(inflater, null, false);
    }

    public static ActivityMainBinding inflate(LayoutInflater inflater, ViewGroup parent, boolean attachToParent) {
        View root = inflater.inflate(R.layout.activity_main, parent, false);
        if (attachToParent) {
            parent.addView(root);
        }
        return bind(root);
    }

    public static ActivityMainBinding bind(View rootView) {
        int id = R.id.phone;
        EditText phone = (EditText) ViewBindings.findChildViewById(rootView, id);
        if (phone != null) {
            id = R.id.saveAndConnect;
            Button saveAndConnect = (Button) ViewBindings.findChildViewById(rootView, id);
            if (saveAndConnect != null) {
                id = R.id.serverUrl;
                EditText serverUrl = (EditText) ViewBindings.findChildViewById(rootView, id);
                if (serverUrl != null) {
                    id = R.id.status;
                    TextView status = (TextView) ViewBindings.findChildViewById(rootView, id);
                    if (status != null) {
                        return new ActivityMainBinding((ScrollView) rootView, phone, saveAndConnect, serverUrl, status);
                    }
                }
            }
        }
        String missingId = rootView.getResources().getResourceName(id);
        throw new NullPointerException("Missing required view with ID: ".concat(missingId));
    }
}
